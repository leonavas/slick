//! Messages leave each conversation (or thread) in the order they were sent.
//! An upload takes its place in line at once, while its bytes go up; what is
//! sent after it waits until Slack has posted it (or it fails, or is
//! cancelled), so a text doesn't land above the file. Texts go one at a time
//! too: two posts in flight at once can land in either order.

use crate::app::{App, Event};
use crate::attach::Target;
use crate::i18n::tr;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

/// Slack shares a file a moment after `files.completeUploadExternal`
/// answers: what comes next waits for its message, this long at most.
const SHARE_WAIT: Duration = Duration::from_secs(10);

/// Holds an upload's post until its turn; its bytes go up meanwhile.
#[derive(Default)]
pub struct Gate {
    open: Mutex<bool>,
    cv: Condvar,
}

impl Gate {
    fn open(&self) {
        *self.open.lock().unwrap() = true;
        self.cv.notify_all();
    }

    pub fn wait(&self) {
        let mut open = self.open.lock().unwrap();
        while !*open {
            open = self.cv.wait(open).unwrap();
        }
    }
}

enum Turn {
    Text { text: String, broadcast: bool, started: bool },
    /// `posted`: Slack took it, and the files to find in its message.
    Upload { id: u64, gate: Arc<Gate>, posted: Option<(Instant, Vec<String>)> },
}

/// Every box's line, oldest first.
#[derive(Default)]
pub struct Outbox(Vec<(Target, Turn)>);

impl App {
    /// A text for the box's conversation or thread: posted now, or once
    /// what was sent before it is in.
    pub(crate) fn queue_text(&mut self, to: Target, text: String, broadcast: bool) {
        if self.outbox.0.iter().any(|(t, turn)| *t == to && matches!(turn, Turn::Upload { .. })) {
            self.brief(tr("Sends after the file", "Sai depois do arquivo").into(), 3);
        }
        self.outbox.0.push((to.clone(), Turn::Text { text, broadcast, started: false }));
        self.pump(&to);
    }

    /// An upload takes its place in line; its gate opens on its turn.
    pub(crate) fn queue_upload(&mut self, to: &Target, id: u64) -> Arc<Gate> {
        let gate = Arc::new(Gate::default());
        self.outbox.0.push((to.clone(), Turn::Upload { id, gate: gate.clone(), posted: None }));
        self.pump(to);
        gate
    }

    /// The text at the head of `to`'s line got Slack's answer.
    pub(crate) fn text_done(&mut self, to: &Target) {
        if let Some(i) = self.outbox.0.iter().position(|(t, _)| t == to).filter(|&i| matches!(self.outbox.0[i].1, Turn::Text { started: true, .. })) {
            self.outbox.0.remove(i);
            self.pump(to);
        }
    }

    /// An upload ended: posted (its files' ids, to wait for its message), or
    /// failed or cancelled (`None`), which lets the next one go now.
    pub(crate) fn upload_done(&mut self, id: u64, files: Option<Vec<String>>) {
        let Some(i) = self.outbox.0.iter().position(|(_, turn)| matches!(turn, Turn::Upload { id: x, .. } if *x == id)) else { return };
        match (files, &mut self.outbox.0[i].1) {
            (Some(ids), Turn::Upload { posted, .. }) => *posted = Some((Instant::now(), ids)),
            (_, turn) => {
                // A worker still waiting for its turn wakes, sees the cancel and stops.
                if let Turn::Upload { gate, .. } = turn {
                    gate.open();
                }
                let (to, _) = self.outbox.0.remove(i);
                self.pump(&to);
            }
        }
        self.tick_outbox();
    }

    /// A posted upload whose message is in, or has waited long enough, lets
    /// the next one go.
    pub(crate) fn tick_outbox(&mut self) {
        let shared = |app: &App, to: &Target, ids: &[String]| {
            let has = |m: &crate::slack::Message| m.files.iter().any(|f| ids.contains(&f.id));
            match &to.thread {
                None => app.messages.get(&to.chan).is_some_and(|l| l.iter().rev().take(20).any(has)),
                Some(ts) => app.thread.as_ref().filter(|t| t.chan == to.chan && t.ts == *ts).is_some_and(|t| t.msgs.iter().rev().take(20).any(has)),
            }
        };
        let done: Vec<usize> = (0..self.outbox.0.len())
            .filter(|&i| match &self.outbox.0[i] {
                (to, Turn::Upload { posted: Some((at, ids)), .. }) => at.elapsed() >= SHARE_WAIT || shared(self, to, ids),
                _ => false,
            })
            .collect();
        for i in done.into_iter().rev() {
            let (to, _) = self.outbox.0.remove(i);
            self.pump(&to);
        }
    }

    /// Lets the head of `to`'s line go, if it hasn't.
    fn pump(&mut self, to: &Target) {
        let Some((_, head)) = self.outbox.0.iter_mut().find(|(t, _)| t == to) else { return };
        match head {
            Turn::Upload { gate, .. } => gate.open(),
            Turn::Text { started: true, .. } => {}
            Turn::Text { text, broadcast, started } => {
                *started = true;
                let (text, broadcast, chan) = (text.clone(), *broadcast, to.chan.clone());
                match to.thread.clone() {
                    None => self.spawn(move |s| {
                        let res = s.post(&chan, &text);
                        Event::Sent { chan, text, res }
                    }),
                    Some(ts) => self.spawn(move |s| {
                        let res = s.reply(&chan, &ts, &text, broadcast);
                        Event::Replied { chan, ts, text, res }
                    }),
                }
            }
        }
    }
}

#[cfg(all(test, feature = "demo"))]
mod tests {
    use super::*;
    use crate::slack::{parse_message, Creds, Slack};
    use serde_json::json;
    use std::sync::mpsc::{self, Receiver};

    const QUIET: Duration = Duration::from_millis(400);
    const PATIENCE: Duration = Duration::from_secs(15);

    fn app() -> (App, Receiver<Event>) {
        std::env::set_var("SLICK_DEMO", "1");
        let (tx, rx) = mpsc::channel();
        (App::new(Slack::new(Creds::default()), tx, crate::cache::Cache::default(), None, false), rx)
    }

    fn to(chan: &str, thread: Option<&str>) -> Target {
        Target { chan: chan.into(), thread: thread.map(String::from) }
    }

    fn is_open(g: &Gate) -> bool {
        *g.open.lock().unwrap()
    }

    /// The next post's answer (Sent or Replied) within `wait`, other events dropped.
    fn next_post(rx: &Receiver<Event>, wait: Duration) -> Option<(Event, String)> {
        let until = Instant::now() + wait;
        while let Some(left) = until.checked_duration_since(Instant::now()) {
            match rx.recv_timeout(left) {
                Ok(ev @ (Event::Sent { .. } | Event::Replied { .. })) => {
                    let text = match &ev {
                        Event::Sent { text, .. } | Event::Replied { text, .. } => text.clone(),
                        _ => unreachable!(),
                    };
                    return Some((ev, text));
                }
                Ok(_) => {}
                Err(_) => return None,
            }
        }
        None
    }

    #[test]
    fn texts_go_one_at_a_time_in_order() {
        let (mut app, rx) = app();
        let t = to("C0BOOK", None);
        app.queue_text(t.clone(), "first".into(), false);
        app.queue_text(t.clone(), "second".into(), false);
        let (ev, text) = next_post(&rx, PATIENCE).expect("first posted");
        assert_eq!(text, "first");
        assert!(next_post(&rx, QUIET).is_none(), "second went before first was in");
        app.handle(ev);
        let (_, text) = next_post(&rx, PATIENCE).expect("second posted");
        assert_eq!(text, "second");
    }

    #[test]
    fn text_waits_for_the_upload_before_it() {
        let (mut app, rx) = app();
        let t = to("C0BOOK", None);
        let first = app.queue_upload(&t, 1);
        assert!(is_open(&first), "the head of the line goes at once");
        app.queue_text(t.clone(), "after the file".into(), false);
        let second = app.queue_upload(&t, 2);
        assert!(!is_open(&second));
        assert!(next_post(&rx, QUIET).is_none(), "text went before the upload ahead of it");

        // The first upload failed: the text goes, the second upload still waits for it.
        app.upload_done(1, None);
        let (ev, text) = next_post(&rx, PATIENCE).expect("text posted");
        assert_eq!(text, "after the file");
        assert!(!is_open(&second));
        app.handle(ev);
        assert!(is_open(&second));
    }

    #[test]
    fn posted_upload_holds_the_line_until_its_message_is_in() {
        let (mut app, rx) = app();
        let t = to("C0MUSIC", None);
        app.queue_upload(&t, 7);
        app.upload_done(7, Some(vec!["F0SHARED".into()]));
        app.queue_text(t.clone(), "caption".into(), false);
        app.tick_outbox();
        assert!(next_post(&rx, QUIET).is_none(), "text went before the file's message");

        let m = parse_message(&json!({ "ts": "1760000000.000100", "user": "U0ME", "text": "", "files": [{ "id": "F0SHARED", "name": "a.png" }] }));
        app.messages.entry("C0MUSIC".into()).or_default().push(m);
        app.tick_outbox();
        assert_eq!(next_post(&rx, PATIENCE).expect("text posted").1, "caption");
    }

    #[test]
    fn posted_upload_lets_go_after_the_wait() {
        let (mut app, rx) = app();
        let t = to("C0MUSIC", Some("1760000000.000001"));
        app.queue_upload(&t, 8);
        app.upload_done(8, Some(vec!["F0NEVER".into()]));
        app.queue_text(t.clone(), "reply".into(), false);
        assert!(next_post(&rx, QUIET).is_none());
        if let Some((_, Turn::Upload { posted: Some((at, _)), .. })) = app.outbox.0.first_mut() {
            *at = Instant::now() - SHARE_WAIT - Duration::from_secs(1);
        }
        app.tick_outbox();
        let (ev, text) = next_post(&rx, PATIENCE).expect("reply posted");
        assert_eq!(text, "reply");
        assert!(matches!(ev, Event::Replied { .. }));
    }

    #[test]
    fn cancelling_a_waiting_upload_wakes_it_and_keeps_the_line() {
        let (mut app, rx) = app();
        let t = to("C0BOOK", Some("1760000000.000002"));
        let first = app.queue_upload(&t, 1);
        let second = app.queue_upload(&t, 2);
        app.queue_text(t.clone(), "last".into(), false);
        assert!(is_open(&first) && !is_open(&second));
        app.upload_done(2, None);
        assert!(is_open(&second), "a cancelled upload's worker must wake to stop");
        assert!(next_post(&rx, QUIET).is_none(), "text went before the first upload");
        app.upload_done(1, None);
        assert_eq!(next_post(&rx, PATIENCE).expect("text posted").1, "last");
    }

    #[test]
    fn other_boxes_dont_wait() {
        let (mut app, rx) = app();
        app.queue_upload(&to("C0BOOK", None), 1);
        app.queue_text(to("C0MUSIC", None), "elsewhere".into(), false);
        assert_eq!(next_post(&rx, PATIENCE).expect("posted").1, "elsewhere");
        app.queue_text(to("C0BOOK", Some("1760000000.000003")), "in a thread".into(), false);
        assert_eq!(next_post(&rx, PATIENCE).expect("posted").1, "in a thread");
    }

    /// The whole way: a snippet goes up through `Slack::upload`, a text is
    /// sent right after, and Slack ends up with the file first.
    #[test]
    fn snippet_then_text_land_in_that_order() {
        let (mut app, rx) = app();
        let chan = "C0BOOK".to_string();
        app.current = Some(chan.clone());
        app.send_snippet(to(&chan, None), "notes".into(), "text".into(), "a\nb\n".into(), String::new());
        app.queue_text(to(&chan, None), "right after".into(), false);

        let until = Instant::now() + PATIENCE;
        let (mut uploaded, mut posted) = (None, None);
        while posted.is_none() && Instant::now() < until {
            match rx.recv_timeout(Duration::from_millis(100)) {
                Ok(Event::Attach(crate::attach::Ev::Sent { id, res })) => {
                    assert!(res.is_ok(), "upload failed: {:?}", res.as_ref().err());
                    uploaded = Some(Instant::now());
                    app.handle(Event::Attach(crate::attach::Ev::Sent { id, res }));
                }
                Ok(ev @ Event::Sent { .. }) => {
                    assert!(uploaded.is_some(), "text posted before the snippet");
                    posted = Some(Instant::now());
                    app.handle(ev);
                }
                Ok(ev) => app.handle(ev),
                Err(_) => {}
            }
            app.tick_outbox();
        }
        assert!(posted.is_some(), "text never posted");
        let list = &app.messages[&chan];
        let file_at = list.iter().position(|m| m.files.iter().any(|f| f.name.starts_with("notes"))).expect("snippet's message in");
        let text_at = list.iter().position(|m| m.text == "right after").expect("text in");
        assert!(file_at < text_at, "text landed above the file");
    }
}
