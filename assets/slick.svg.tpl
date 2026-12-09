<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 128 128">
  <title>slick</title>
  <desc>slick's woven hash in the theme's colors: two rows in the main color, two columns pale, with a hard shadow.</desc>
  <defs>
    <linearGradient id="main" gradientUnits="userSpaceOnUse" x1="20" y1="20" x2="108" y2="108">
      <stop stop-color="{{ icon_main }}"/>
      <stop offset="1" stop-color="{{ icon_main_end }}"/>
    </linearGradient>
    <mask id="mT" maskUnits="userSpaceOnUse" x="0" y="0" width="128" height="128"><rect width="128" height="128" fill="#fff"/><line x1="51.9" y1="31.8" x2="46" y2="64.2" stroke="#000" stroke-width="26"/></mask>
    <mask id="mB" maskUnits="userSpaceOnUse" x="0" y="0" width="128" height="128"><rect width="128" height="128" fill="#fff"/><line x1="82" y1="63.8" x2="76.1" y2="96.2" stroke="#000" stroke-width="26"/></mask>
    <mask id="mL" maskUnits="userSpaceOnUse" x="0" y="0" width="128" height="128"><rect width="128" height="128" fill="#fff"/><line x1="26.9" y1="80" x2="59.3" y2="80" stroke="#000" stroke-width="26"/></mask>
    <mask id="mR" maskUnits="userSpaceOnUse" x="0" y="0" width="128" height="128"><rect width="128" height="128" fill="#fff"/><line x1="68.7" y1="48" x2="101.1" y2="48" stroke="#000" stroke-width="26"/></mask>
    <g id="hash" stroke-width="18" stroke-linecap="round">
      <line x1="20" y1="48" x2="108" y2="48" mask="url(#mT)"/>
      <line x1="20" y1="80" x2="108" y2="80" mask="url(#mB)"/>
      <line x1="54" y1="20" x2="38" y2="108" mask="url(#mL)"/>
      <line x1="90" y1="20" x2="74" y2="108" mask="url(#mR)"/>
    </g>
  </defs>
  <g transform="translate(64 64) scale(0.95) translate(-64 -64)">
    <use href="#hash" stroke="{{ icon_shadow }}" transform="translate(0 2.6)"/>
    <g stroke-width="18" stroke-linecap="round">
      <line x1="20" y1="48" x2="108" y2="48" stroke="url(#main)" mask="url(#mT)"/>
      <line x1="20" y1="80" x2="108" y2="80" stroke="url(#main)" mask="url(#mB)"/>
      <line x1="54" y1="20" x2="38" y2="108" stroke="{{ icon_paper }}" mask="url(#mL)"/>
      <line x1="90" y1="20" x2="74" y2="108" stroke="{{ icon_paper }}" mask="url(#mR)"/>
    </g>
  </g>
</svg>
