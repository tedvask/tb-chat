// Styles of the chat view. They live inside a shadow root, so the styles of
// the e-mail being displayed cannot leak in and these cannot leak out.
var TBCHAT_CSS = `
/* The host element is reset with an inline "all: initial" (the e-mail's own
   styles can reach it), so everything visual starts at .wrap. */
.wrap {
  color-scheme: light dark;
  font: 14px/1.45 system-ui, -apple-system, "Segoe UI", "Noto Sans", sans-serif;
  color: CanvasText;
  background: Canvas;
  --line: light-dark(#d9dce2, #44474f);
  --soft: light-dark(#eef0f3, #2c2e35);
  --mine: light-dark(#d9eaff, #244b7c);
  --accent: light-dark(#0b62d6, #6fb0ff);
  --dim: light-dark(#5d6470, #a4a9b4);
}
* { box-sizing: border-box; }
.wrap { display: flex; flex-direction: column; min-height: 100vh; padding: 0 max(14px, calc(50% - 440px)); }
.wrap.original { min-height: 0; }
.wrap.original .list, .wrap.original .composer { display: none; }

.bar { position: sticky; top: 0; z-index: 2; display: flex; align-items: center; gap: 10px; padding: 6px 0; background: Canvas; color: var(--dim); font-size: 12px; }
.bar .count { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
button { font: inherit; color: inherit; cursor: pointer; }
.link { border: 0; background: none; padding: 2px 4px; color: var(--accent); border-radius: 4px; }
.link:hover { text-decoration: underline; }
.link:disabled { color: var(--dim); cursor: default; text-decoration: none; }
:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }

.list { display: flex; flex-direction: column; gap: 3px; margin-top: auto; padding: 6px 0 12px; }
.day { align-self: center; margin: 10px 0 6px; padding: 2px 11px; border-radius: 11px; background: var(--soft); color: var(--dim); font-size: 12px; }
.row { display: flex; align-items: flex-end; gap: 6px; }
.row.mine { justify-content: flex-end; }
/* The "reply to this message" arrow next to a bubble, on the side that faces the middle. */
.act { flex: none; position: sticky; bottom: calc(var(--ch, 100px) + 8px); width: 28px; height: 28px; margin-bottom: 1px; padding: 0; border: 1px solid var(--line); border-radius: 50%; background: Canvas; color: var(--dim); font-size: 15px; line-height: 1; opacity: 0; transition: opacity .12s; }
.act[hidden] { display: none; }
.row.mine .act { order: -1; }
.row:hover .act, .row[data-picked] .act, .act:focus-visible { opacity: 1; }
.act:hover { border-color: var(--accent); color: var(--accent); }
@keyframes flash { 0%, 55% { box-shadow: 0 0 0 3px var(--accent); } 100% { box-shadow: 0 0 0 3px transparent; } }
.row[data-flash] .bubble { animation: flash 2.2s ease-out; }
.row.first { margin-top: 7px; }
.bubble { position: relative; min-width: 96px; max-width: min(78%, 640px); padding: 6px 11px 5px; border-radius: 15px; background: var(--soft); }
.row.mine .bubble { background: var(--mine); }
.row:not(.mine).first .bubble { border-top-left-radius: 5px; }
.row.mine.first .bubble { border-top-right-radius: 5px; }
.row.current .bubble { box-shadow: 0 0 0 1.5px var(--accent); }
.row.local .bubble { opacity: .75; }
.author { font-size: 12.5px; font-weight: 600; color: light-dark(hsl(var(--h) 65% 34%), hsl(var(--h) 70% 74%)); }
/* Which message this one answers, when that is not the one right above. */
.ref { display: block; max-width: 100%; margin: 2px 0 3px; padding: 1px 7px; border: 0; border-left: 3px solid var(--accent); border-radius: 3px; background: light-dark(rgb(0 0 0 / .05), rgb(255 255 255 / .08)); color: var(--dim); font-size: 12.5px; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; user-select: none; }
.ref[hidden] { display: none; }
.ref b, .tgo b { color: var(--accent); font-weight: 600; }
.ref:hover { background: light-dark(rgb(0 0 0 / .09), rgb(255 255 255 / .14)); }
.text { white-space: pre-wrap; overflow-wrap: anywhere; }
mark.hit { border-radius: 2px; background: light-dark(#ffe17a, #7a6400); color: inherit; transition: background-color .7s; }
mark.hit.out { background: transparent; }
.text a { color: var(--accent); }
.text.loading { min-height: 3em; color: var(--dim); font-style: italic; }
.bubble.rich { max-width: min(100%, 760px); }
.quote { margin: 3px 0; padding-left: 8px; border-left: 3px solid var(--line); color: var(--dim); cursor: pointer; }
.quote:hover { border-left-color: var(--accent); }
.quote.folded { display: flex; flex-direction: column; justify-content: flex-end; max-height: 4.35em; overflow: hidden; mask-image: linear-gradient(to bottom, transparent, #000 1.3em); }
.big { color: var(--dim); }
.more { display: block; margin: 0 0 3px; }
.atts { display: flex; flex-wrap: wrap; gap: 5px; margin: 5px 0 2px; }
.att { max-width: 100%; padding: 3px 9px; border: 1px solid var(--line); border-radius: 9px; background: Canvas; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12.5px; }
.att:hover { border-color: var(--accent); }
.att small { color: var(--dim); }
.meta { display: flex; justify-content: flex-end; align-items: center; gap: 6px; margin-top: 1px; color: var(--dim); font-size: 11px; }
.meta .link { visibility: hidden; padding: 0 2px; color: var(--dim); font-size: 11px; }
.bubble:hover .meta .link, .meta .link:focus-visible { visibility: visible; }
.unread { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); }

.jump { position: absolute; right: 2px; bottom: calc(100% + 10px); min-width: 38px; height: 38px; padding: 0 12px; border: 1px solid var(--line); border-radius: 19px; background: Canvas; color: CanvasText; font-size: 17px; line-height: 1; box-shadow: 0 1px 6px rgb(0 0 0 / .25); }
.jump:hover { border-color: var(--accent); color: var(--accent); }
.jump.new { border-color: var(--accent); background: var(--accent); color: Canvas; font-size: 12.5px; }
.jump[hidden] { display: none; }
.qpill { position: fixed; z-index: 4; height: 28px; padding: 0 12px; border: 1px solid var(--accent); border-radius: 14px; background: var(--accent); color: Canvas; font: inherit; font-size: 12.5px; font-weight: 600; cursor: pointer; box-shadow: 0 2px 8px rgb(0 0 0 / .25); }
.qpill[hidden] { display: none; }
.meta, .day, .more, .act { user-select: none; }

.composer { position: sticky; bottom: 0; z-index: 2; padding: 7px 0 10px; border-top: 1px solid var(--line); background: Canvas; }
.head { display: flex; align-items: center; gap: 8px; margin: 0 4px 5px; color: var(--dim); font-size: 12px; }
.from { flex: none; max-width: 45%; padding: 1px 4px; border: 1px solid var(--line); border-radius: 6px; background: Canvas; color: CanvasText; font: inherit; }
.to { flex: 1; display: flex; flex-wrap: wrap; align-items: center; gap: 4px; min-width: 0; max-height: 4.9em; overflow-y: auto; }
.chip { display: inline-flex; align-items: center; max-width: 230px; padding: 0 4px 0 8px; border: 1px solid var(--line); border-radius: 10px; background: var(--soft); color: CanvasText; white-space: nowrap; }
.chip.copy { background: none; }
.chip > span { overflow: hidden; text-overflow: ellipsis; }
.chip.solo { padding-right: 8px; }
.cx, .tx { flex: none; border: 0; border-radius: 50%; background: none; padding: 0 3px; color: var(--dim); font-size: 10.5px; line-height: 1.7; }
.cx:hover, .tx:hover { color: light-dark(#b3261e, #ff8a80); }
.cadd { flex: none; width: 20px; height: 20px; padding: 0; border: 1px solid var(--line); border-radius: 50%; background: Canvas; color: var(--dim); line-height: 1; }
.cadd:hover { border-color: var(--accent); color: var(--accent); }
.creset { font-size: 11.5px; }
.target { display: flex; align-items: center; gap: 6px; margin: 0 4px 6px; padding-left: 8px; border-left: 3px solid var(--accent); color: var(--dim); font-size: 12.5px; }
.target[hidden] { display: none; }
.target.full::after { content: attr(data-note); flex: none; order: 1; padding: 0 7px; border-radius: 9px; background: var(--soft); font-size: 11.5px; }
.tgo { flex: 1; min-width: 0; padding: 2px 0; border: 0; background: none; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.tx { order: 2; font-size: 12px; }
.pick { position: absolute; left: 4px; bottom: calc(100% - 6px); z-index: 5; display: flex; flex-direction: column; gap: 1px; min-width: 250px; max-width: min(430px, 92%); max-height: 50vh; overflow-y: auto; padding: 5px; border: 1px solid var(--line); border-radius: 10px; background: Canvas; box-shadow: 0 4px 16px rgb(0 0 0 / .25); font-size: 13px; }
.pick[hidden] { display: none; }
.popt { padding: 5px 8px; border: 0; border-radius: 6px; background: none; color: var(--dim); text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.popt b { color: CanvasText; font-weight: 600; }
.popt:hover, .popt:focus-visible { background: var(--soft); }
.pin { margin-top: 3px; padding: 5px 8px; border: 1px solid var(--line); border-radius: 6px; background: Canvas; color: CanvasText; font: inherit; }
.pin:focus { border-color: var(--accent); outline: 0; }
.pin.bad { border-color: light-dark(#b3261e, #ff8a80); }
.toast { position: fixed; left: 50%; bottom: calc(var(--ch, 100px) + 16px); z-index: 6; transform: translateX(-50%); max-width: 90%; padding: 6px 14px; border-radius: 14px; background: CanvasText; color: Canvas; font-size: 12.5px; box-shadow: 0 2px 10px rgb(0 0 0 / .3); }
.toast[hidden] { display: none; }
.line { display: flex; align-items: flex-end; gap: 7px; }
textarea { flex: 1; min-height: 36px; max-height: 40vh; padding: 7px 13px; border: 1px solid var(--line); border-radius: 18px; background: Canvas; color: CanvasText; font: inherit; resize: none; }
textarea:focus { border-color: var(--accent); outline: 0; }
.btn { height: 36px; padding: 0 14px; border: 1px solid var(--line); border-radius: 18px; background: Canvas; }
.btn.send { border-color: var(--accent); background: var(--accent); color: Canvas; font-weight: 600; }
.btn:disabled { opacity: .5; cursor: default; }
.btn.small { height: 24px; padding: 0 10px; border-radius: 12px; color: CanvasText; font-size: 12px; }
.btn.small:hover { border-color: var(--accent); }
.err { margin: 5px 4px 0; color: light-dark(#b3261e, #ff8a80); font-size: 12px; }
.err:empty { display: none; }
`;

// Styles for the inside of a bubble that shows the HTML of a mail. Each such
// bubble has a shadow root of its own, so the mail's CSS stays in its bubble.
var TBCHAT_HTML_CSS = `
/* white-space: the bubble around is "pre-wrap" for plain text, which would show the line breaks of the HTML source. */
.m { overflow-x: auto; overflow-wrap: anywhere; white-space: normal; contain: layout; }
.m.paper { color-scheme: light; margin: 3px 0; padding: 8px 10px; border-radius: 9px; background: #fff; color: #1b1b1b; }
@media (prefers-color-scheme: dark) {
  /* Colours picked for a white page are unreadable on a dark bubble. */
  .m:not(.paper) *:not(a):not(blockquote):not(.qmore):not(mark) { color: inherit !important; background-color: transparent !important; }
}
.m a { color: light-dark(#0b62d6, #6fb0ff); }
.m img { max-width: 100% !important; height: auto; }
.m table { max-width: 100%; }
.m pre { white-space: pre-wrap; }
.m p { margin: 0 0 .55em; }
.m > :first-child { margin-top: 0 !important; }
.m > :last-child { margin-bottom: 0 !important; }
.m blockquote pre { margin: 0; font: inherit; white-space: pre-wrap; }
.m blockquote.folded { display: flex; flex-direction: column; justify-content: flex-end; max-height: 4.4em; overflow: hidden; mask-image: linear-gradient(to bottom, transparent, #000 1.3em); }
.qmore { display: block; margin: 2px 0 0; padding: 0 2px; border: 0; background: none; color: light-dark(#0b62d6, #6fb0ff); font: inherit; font-size: 12px; cursor: pointer; }
.qmore:hover { text-decoration: underline; }
mark.hit { border-radius: 2px; background: light-dark(#ffe17a, #7a6400); color: inherit; transition: background-color .7s; }
.m.paper mark.hit { background: #ffe17a; }
mark.hit.out, .m.paper mark.hit.out { background: transparent; }
.m blockquote:hover { border-left-color: light-dark(#0b62d6, #6fb0ff) !important; }
.m blockquote { cursor: pointer; margin: 4px 0 !important; padding: 0 0 0 8px !important; border: 0 !important; border-left: 3px solid light-dark(#d9dce2, #44474f) !important; color: light-dark(#5d6470, #a4a9b4); }
`;
