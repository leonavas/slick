import { error, redirect } from 'pragma/server'

const videoTypes = { 'slick-trailer.mp4': 'video/mp4' }

export async function GET({ params, files, request }) {
  const contentType = videoTypes[params.file]
  if (!contentType) error(404, 'Not found')
  if (!files) redirect(302, `/media/${params.file}`)
  const ranged = request.headers.has('range')
  const video = await files.get(params.file, ranged ? { range: request.headers } : undefined)
  if (!video) error(404, 'Not found')
  const headers = new Headers({
    'content-type': contentType,
    'accept-ranges': 'bytes',
    'etag': video.httpEtag,
    'cache-control': 'public, max-age=86400'
  })
  if (ranged && video.range) {
    const span = video.range
    const suffixed = typeof span.suffix === 'number'
    const offset = suffixed ? Math.max(0, video.size - span.suffix) : (span.offset ?? 0)
    const length = suffixed ? video.size - offset : (span.length ?? video.size - offset)
    headers.set('content-range', `bytes ${offset}-${offset + length - 1}/${video.size}`)
    headers.set('content-length', String(length))
    return new Response(video.body, { status: 206, headers })
  }
  headers.set('content-length', String(video.size))
  return new Response(video.body, { headers })
}
