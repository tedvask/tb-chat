// Runs inside the displayed message. Asks the background page for the whole
// conversation and, if there is one, shows it as chat bubbles in place of the
// message body. The original body stays in the page and is one click away.
(() => {
  if (window.top !== window || window.tbChatLoaded) {
    return;
  }
  window.tbChatLoaded = true;

  const t = (key, ...subs) => browser.i18n.getMessage(key, subs) || key;
  const lang = browser.i18n.getUILanguage();
  const timeFmt = new Intl.DateTimeFormat(lang, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const dayFmt = new Intl.DateTimeFormat(lang, { day: "numeric", month: "long" });
  const dayYearFmt = new Intl.DateTimeFormat(lang, { day: "numeric", month: "long", year: "numeric" });
  const relFmt = new Intl.RelativeTimeFormat(lang, { numeric: "auto" });
  const fullFmt = new Intl.DateTimeFormat(lang, { dateStyle: "full", timeStyle: "short", hourCycle: "h23" });

  const port = browser.runtime.connect({ name: "tb-chat" });
  let ui = null;
  let items = [];
  const rows = new Map(); // key -> row parts
  let original = false;
  // The message the view holds on to while text and pictures load and change
  // heights: { key, block, top, y }. null once the reader has scrolled away.
  let stick = null;
  let sending = false;
  // A reply answers the newest message and goes to everyone on it, unless changed in the chat:
  let target = null; // { key, full }: the message picked to answer; full = with a quote of all of it
  let reply = { to: [], cc: [] }; // who a reply to that message goes to
  let custom = null; // the same, once changed by hand
  let people = []; // everyone in the conversation: who can be added
  let hit = null; // { key, needles, until }: text to light up in a message once it is on screen
  let findId = 0;
  let quoteFrom = null; // the message the current selection was made in
  let draftTimer = null;
  let needTimer = null;
  const needed = new Set();

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) {
      node.className = className;
    }
    if (text != null) {
      node.textContent = text;
    }
    return node;
  }

  // Bodies are loaded for the messages on screen (and a bit around) only: for
  // mail that is not kept offline every body is a download from the server.
  const watcher = new IntersectionObserver(
    entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          needed.add(entry.target.dataset.key);
        }
      }
      clearTimeout(needTimer);
      needTimer = setTimeout(requestBodies, 60);
    },
    { rootMargin: "500px 0px" }
  );

  function requestBodies() {
    const middle = window.innerHeight / 2;
    const keys = [...needed]
      .filter(key => rows.has(key) && !rows.get(key).hasBody)
      .map(key => {
        const rect = rows.get(key).row.getBoundingClientRect();
        return { key, distance: Math.abs((rect.top + rect.bottom) / 2 - middle) };
      })
      .sort((a, b) => a.distance - b.distance)
      .map(entry => entry.key);
    needed.clear();
    if (keys.length) {
      port.postMessage({ t: "need", keys });
    }
  }

  function build() {
    const pageStyle = el("style");
    pageStyle.textContent =
      "html.tb-chat-on body > :not(#tb-chat-host) { display: none !important; }" +
      "html.tb-chat-on body { margin: 0 !important; padding: 0 !important; }";
    document.head.append(pageStyle);

    const host = el("div");
    host.id = "tb-chat-host";
    // The e-mail's own stylesheet can target any element of the page, this one included.
    host.style.cssText = "all: initial !important; display: block !important;";
    const root = host.attachShadow({ mode: "closed" });
    const style = el("style");
    style.textContent = TBCHAT_CSS;

    const wrap = el("div", "wrap");
    const bar = el("div", "bar");
    const count = el("span", "count");
    const older = el("button", "link");
    older.type = "button";
    older.hidden = true;
    older.addEventListener("click", () => port.postMessage({ t: "searchAll" }));
    const toggle = el("button", "btn small");
    toggle.type = "button";
    toggle.addEventListener("click", () => setOriginal(!original));
    bar.append(count, older, toggle);

    const list = el("div", "list");
    list.setAttribute("role", "log");
    list.addEventListener("click", onLinkClick);

    const jump = el("button", "jump", "↓");
    jump.type = "button";
    jump.hidden = true;
    jump.title = t("toLatest");
    jump.setAttribute("aria-label", t("toLatest"));
    jump.addEventListener("click", toLatest);

    const composer = el("div", "composer");
    const head = el("div", "head");
    const from = el("select", "from");
    from.title = t("fromTitle");
    from.setAttribute("aria-label", t("fromTitle"));
    from.addEventListener("change", () => port.postMessage({ t: "from", identityId: from.value }));
    const to = el("div", "to");
    head.append(from, to);

    // What the reply answers, when that is not simply the newest message.
    const targetBar = el("div", "target");
    targetBar.hidden = true;
    const targetGo = el("button", "tgo");
    targetGo.type = "button";
    targetGo.addEventListener("click", () => target && jumpTo(target.key));
    const targetX = el("button", "tx", "✕");
    targetX.type = "button";
    targetX.title = t("cancelTarget");
    targetX.setAttribute("aria-label", t("cancelTarget"));
    targetX.addEventListener("click", () => setTarget(null));
    targetBar.append(targetGo, targetX);

    const pick = el("div", "pick");
    pick.hidden = true;
    const toast = el("div", "toast");
    toast.hidden = true;
    toast.setAttribute("role", "status");
    const line = el("div", "line");
    const input = el("textarea");
    input.rows = 1;
    input.placeholder = t("placeholder");
    input.setAttribute("aria-label", t("placeholder"));
    const full = el("button", "btn", t("editor"));
    full.type = "button";
    full.title = t("editorTitle");
    const send = el("button", "btn send", t("send"));
    send.type = "button";
    send.title = t("sendTitle");
    const err = el("div", "err");
    line.append(input, full, send);
    composer.append(jump, targetBar, head, line, err, pick);

    // "Quote" comes up next to a selection made in the messages and puts it into the reply.
    const quote = el("button", "qpill", t("quote"));
    quote.type = "button";
    quote.hidden = true;
    quote.title = t("quoteTitle");
    quote.addEventListener("mousedown", e => e.preventDefault()); // the click must not drop the selection
    quote.addEventListener("click", quoteSelection);
    list.addEventListener("mouseup", e => {
      const row = e.target.closest?.(".row");
      setTimeout(() => offerQuote(e.clientX, e.clientY, row?.dataset.key), 0);
    });
    // A click on a message picks it: its "reply" arrow stays in view.
    list.addEventListener("click", e => {
      const row = e.target.closest?.(".row");
      for (const other of list.querySelectorAll(".row[data-picked]")) {
        if (other !== row) {
          other.removeAttribute("data-picked");
        }
      }
      if (row && !selectedText()) {
        row.setAttribute("data-picked", "");
      }
    });
    wrap.addEventListener("mousedown", e => {
      if (!pick.hidden && !e.target.closest?.(".pick, .cadd")) {
        pick.hidden = true;
      }
    });
    document.addEventListener("selectionchange", () => {
      if (!selectedText()) {
        hideQuote();
      }
    });

    shield(input);
    input.addEventListener("keydown", e => {
      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        submit();
      }
    });
    input.addEventListener("input", () => {
      autosize();
      clearTimeout(draftTimer);
      draftTimer = setTimeout(() => port.postMessage({ t: "draft", text: input.value }), 400);
    });
    send.addEventListener("click", submit);
    full.addEventListener("click", () => port.postMessage({ t: "compose" }));

    wrap.append(bar, list, composer, quote, toast);
    root.append(style, wrap);
    document.body.prepend(host);

    window.addEventListener("scroll", onScroll, { passive: true });
    new ResizeObserver(() => {
      applyStick();
      updateJump();
    }).observe(list);
    // The reply box grows with the text: things that stay clear of it follow its height.
    new ResizeObserver(() => wrap.style.setProperty("--ch", composer.offsetHeight + "px")).observe(composer);
    document.addEventListener("visibilitychange", reportSeen);

    ui = { wrap, bar, count, older, toggle, list, jump, from, to, input, send, full, err, quote, targetBar, targetGo, pick, toast };
  }

  /** A box to type in, inside a displayed message: Thunderbird's own keys must not act on the typing. */
  function shield(input) {
    // Single-key shortcuts (a = archive, j = junk, ...) stay away.
    for (const type of ["keydown", "keypress", "keyup"]) {
      input.addEventListener(type, e => e.stopPropagation());
    }
    input.addEventListener("keydown", e => {
      if (e.repeat && (e.key === "Backspace" || e.key === "Delete") && !e.isComposing) {
        // Thunderbird cancels a held Backspace or Delete wherever a message is displayed,
        // so that a long key press cannot delete several mails. That reaches this box
        // too and cannot be switched off from here: the repeats are carried out here.
        e.preventDefault();
        erase(input, e.key === "Delete", e.ctrlKey || e.altKey);
      }
    });
  }

  const selectedText = () => String(window.getSelection() || "").replace(/\u00a0/g, " ").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

  function offerQuote(x, y, key) {
    if (original || !selectedText()) {
      hideQuote();
      return;
    }
    quoteFrom = key || null;
    const pill = ui.quote;
    pill.hidden = false;
    const { width, height } = pill.getBoundingClientRect();
    const floor = ui.input.getBoundingClientRect().top - 12; // not over the reply box
    pill.style.left = Math.max(8, Math.min(x + 6, window.innerWidth - width - 8)) + "px";
    pill.style.top = (y + 14 + height > floor ? Math.max(8, y - height - 14) : y + 14) + "px";
  }

  function hideQuote() {
    if (ui && !ui.quote.hidden) {
      ui.quote.hidden = true;
    }
  }

  /**
   * What Backspace (or Delete, with `forward`) does in a text box: the selection goes,
   * else the character at the caret, or with `word` everything up to the edge of the word.
   */
  function erase(input, forward, word) {
    const at = input.selectionStart;
    if (word && at === input.selectionEnd) {
      const run = "(?:[\\p{L}\\p{N}_]+|[^\\p{L}\\p{N}_\\s]+)?";
      if (forward) {
        input.setSelectionRange(at, at + new RegExp(`^\\s*${run}`, "u").exec(input.value.slice(at))[0].length);
      } else {
        input.setSelectionRange(at - new RegExp(`${run}\\s*$`, "u").exec(input.value.slice(0, at))[0].length, at);
      }
    }
    // Through the editor, so that it can be undone and the "input" event follows.
    document.execCommand(forward ? "forwardDelete" : "delete");
  }

  /** The selected text goes into the reply as "> " lines; sending turns those into a real quote. */
  function quoteSelection() {
    const text = selectedText();
    hideQuote();
    if (!text) {
      return;
    }
    const quoted = text.split("\n").map(line => (line.trim() ? `> ${line}` : ">")).join("\n");
    // The reply then answers the message the piece is from, unless a message was picked as a whole.
    if (quoteFrom && rows.has(quoteFrom) && !rows.get(quoteFrom).item.local && !target?.full && target?.key !== quoteFrom) {
      setTarget(quoteFrom, false);
    }
    const input = ui.input;
    const before = input.value && !input.value.endsWith("\n") ? input.value + "\n" : input.value;
    input.value = `${before}${quoted}\n`;
    window.getSelection().removeAllRanges();
    input.dispatchEvent(new Event("input"));
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    input.scrollTop = input.scrollHeight;
  }

  const nameOf = item => (item.mine ? t("you") : item.from.name || item.from.email);

  const BLOCK = "br, div, p, li, tr, td, th, h1, h2, h3, h4, h5, h6, pre, table, ul, ol, blockquote";

  /**
   * The text under `root` as one line, white space collapsed, with the place of
   * every character: { text, at: [[textNode, offset] | null, ...] }.
   */
  function scanText(root, { quotes = true } = {}) {
    const chars = [];
    const at = [];
    let space = true;
    let block = null;
    const gap = () => {
      if (!space) {
        chars.push(" ");
        at.push(null);
        space = true;
      }
    };
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    for (let node; (node = walker.nextNode()); ) {
      if (node.nodeType === 1) {
        if (node.tagName === "BR") {
          gap();
        }
        continue;
      }
      const parent = node.parentElement;
      if (parent.closest("button, style") || (!quotes && parent.closest("blockquote, .quote"))) {
        continue;
      }
      // Text of another paragraph does not run on from the one before.
      const inBlock = parent.closest(BLOCK);
      if (inBlock !== block) {
        gap();
        block = inBlock;
      }
      const data = node.data;
      for (let i = 0; i < data.length; i++) {
        if (/\s/.test(data[i])) {
          gap();
        } else {
          chars.push(data[i]);
          at.push([node, i]);
          space = false;
        }
      }
    }
    return { text: chars.join("").trimEnd(), at };
  }

  /** The beginning of what a message says itself (not what it quotes). */
  function snippetOf(entry) {
    if (!entry.hasBody || !entry.content) {
      return "";
    }
    entry.plain ??= scanText(entry.content, { quotes: false }).text.slice(0, 140);
    return entry.plain;
  }

  /** Wrap the first occurrence of `needle` under `root` in <mark> elements; returns them. */
  function markText(root, needle) {
    const { text, at } = scanText(root);
    const from = text.indexOf(needle);
    if (from < 0) {
      return [];
    }
    const [startNode, startOffset] = at[from];
    const [endNode, endOffset] = at[from + needle.length - 1];
    const range = document.createRange();
    range.setStart(startNode, startOffset);
    range.setEnd(endNode, endOffset + 1);
    const nodes = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node; (node = walker.nextNode()); ) {
      if (range.intersectsNode(node) && !node.parentElement.closest("button, style")) {
        nodes.push(node);
      }
    }
    const marks = [];
    for (const node of nodes) {
      const start = node === startNode ? startOffset : 0;
      const end = node === endNode ? endOffset + 1 : node.data.length;
      if (start >= end || !node.data.slice(start, end).trim()) {
        continue;
      }
      let piece = node;
      if (end < piece.data.length) {
        piece.splitText(end);
      }
      if (start > 0) {
        piece = piece.splitText(start);
      }
      const mark = el("mark", "hit");
      piece.replaceWith(mark);
      mark.append(piece);
      marks.push(mark);
    }
    return marks;
  }

  /** Light up the looked-for text in a message that is on screen, for a few seconds. */
  function markHit(entry) {
    const needles = hit.needles;
    hit = null;
    const marks = needles.flatMap(needle => markText(entry.content, needle));
    if (!marks.length) {
      return;
    }
    // In a long message the place itself, not just the message, comes into view.
    const box = marks[0].getBoundingClientRect();
    if (box.top < ui.bar.offsetHeight + 8 || box.bottom > ui.input.getBoundingClientRect().top - 40) {
      marks[0].scrollIntoView({ block: "center" });
    }
    setTimeout(() => marks.forEach(mark => mark.classList.add("out")), 2600);
    setTimeout(() => {
      for (const mark of marks) {
        const parent = mark.parentNode;
        if (parent) {
          mark.replaceWith(...mark.childNodes);
          parent.normalize();
        }
      }
    }, 3400);
  }

  /** Go to a message of the conversation and make it stand out; optionally light up text in it. */
  function jumpTo(key, needles) {
    const entry = rows.get(key);
    if (!entry) {
      return;
    }
    stick = { key, block: "center" };
    applyStick();
    updateJump();
    entry.row.removeAttribute("data-flash");
    void entry.row.offsetWidth; // so that the animation starts again on a second click
    entry.row.setAttribute("data-flash", "");
    setTimeout(() => entry.row.removeAttribute("data-flash"), 2300);
    hit = needles?.length ? { key, needles, until: Date.now() + 10000 } : null;
    if (hit && entry.hasBody && !entry.big && entry.content) {
      markHit(entry);
    }
  }

  let toastTimer = null;
  function showToast(text) {
    ui.toast.textContent = text;
    ui.toast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (ui.toast.hidden = true), 2800);
  }

  /** A click on a quote: go to the message the quoted lines are from and light them up there. */
  function onQuoteClick(event, quote, row) {
    if (event.defaultPrevented || selectedText() || event.target.closest?.("a, button") || !row) {
      return;
    }
    const lines = quote.innerText.split("\n").map(line => line.replace(/\s+/g, " ").trim().slice(0, 400));
    let needles = [...new Set(lines.filter(line => line.replace(/[^\p{L}\p{N}]/gu, "").length >= 4))].sort((a, b) => b.length - a.length).slice(0, 8);
    if (!needles.length) {
      needles = [lines.join(" ").trim()].filter(line => line.length > 1);
    }
    if (needles.length) {
      port.postMessage({ t: "find", id: ++findId, key: row.dataset.key, needles });
      hit = { find: findId, needles };
    }
  }

  /** Pick the message the reply answers (null: the newest one again). */
  function setTarget(key, full) {
    target = key ? { key, full: !!full } : null;
    custom = null;
    renderTarget();
    port.postMessage({ t: "target", key: key || null, full: !!full });
  }

  function renderTarget() {
    const entry = target && rows.get(target.key);
    ui.targetBar.hidden = !entry;
    if (!entry) {
      return;
    }
    if (!entry.hasBody) {
      needed.add(target.key); // for the words next to the name
      clearTimeout(needTimer);
      needTimer = setTimeout(requestBodies, 60);
    }
    const name = nameOf(entry.item);
    ui.targetGo.replaceChildren("↩ ", el("b", null, name), " ", snippetOf(entry));
    ui.targetGo.title = t("replyingTo", name);
    ui.targetBar.classList.toggle("full", target.full);
    ui.targetBar.dataset.note = target.full ? t("withQuote") : "";
  }

  /** The line above a message that answers another one than the message right before it. */
  function renderRefs() {
    items.forEach((item, index) => {
      const entry = rows.get(item.key);
      const parent = entry.parent && entry.parent !== items[index - 1]?.key ? rows.get(entry.parent) : null;
      entry.ref.hidden = !parent;
      if (parent) {
        entry.ref.replaceChildren("↩ ", el("b", null, nameOf(parent.item)), " ", snippetOf(parent));
        entry.ref.title = t("repliedToTitle");
        if (!parent.hasBody) {
          needed.add(parent.item.key); // for the words next to the name
          clearTimeout(needTimer);
          needTimer = setTimeout(requestBodies, 60);
        }
      }
    });
  }

  const sameAddr = (a, b) => a.email.toLowerCase() === b.email.toLowerCase();

  function changeRecipients(change) {
    const now = custom || reply;
    const next = { to: [...now.to], cc: [...now.cc] };
    change(next);
    custom = next;
    renderRecipients();
    port.postMessage({ t: "recipients", custom });
  }

  /** Who the reply goes to, each with a cross; "+" adds someone of the conversation or a typed address. */
  function renderRecipients() {
    const now = custom || reply;
    const all = [...now.to.map(a => [a, "to"]), ...now.cc.map(a => [a, "cc"])];
    const nodes = [el("span", "tol", t("replyToLabel"))];
    for (const [addr, kind] of all) {
      const chip = el("span", "chip" + (kind === "cc" ? " copy" : "") + (all.length > 1 ? "" : " solo"));
      chip.title = (kind === "cc" ? "Cc: " : "") + (addr.name ? `${addr.name} <${addr.email}>` : addr.email);
      chip.append(el("span", null, addr.name || addr.email));
      if (all.length > 1) {
        const drop = el("button", "cx", "✕");
        drop.type = "button";
        drop.title = t("removeRecipient", addr.name || addr.email);
        drop.setAttribute("aria-label", drop.title);
        drop.addEventListener("click", () => changeRecipients(next => (next[kind] = next[kind].filter(a => !sameAddr(a, addr)))));
        chip.append(drop);
      }
      nodes.push(chip);
    }
    const add = el("button", "cadd", "+");
    add.type = "button";
    add.title = t("addRecipient");
    add.setAttribute("aria-label", add.title);
    add.addEventListener("click", () => (ui.pick.hidden ? openPick() : (ui.pick.hidden = true)));
    nodes.push(add);
    if (custom) {
      const reset = el("button", "link creset", t("resetRecipients"));
      reset.type = "button";
      reset.addEventListener("click", () => {
        custom = null;
        renderRecipients();
        port.postMessage({ t: "recipients", custom: null });
      });
      nodes.push(reset);
    }
    ui.to.replaceChildren(...nodes);
    ui.pick.hidden = true;
  }

  function openPick() {
    const now = custom || reply;
    const have = [...now.to, ...now.cc];
    const nodes = [];
    const add = addr => changeRecipients(next => next.to.push(addr));
    for (const person of people.filter(p => !have.some(a => sameAddr(a, p)))) {
      const option = el("button", "popt");
      option.type = "button";
      option.append(el("b", null, person.name || person.email), person.name ? ` ${person.email}` : "");
      option.addEventListener("click", () => add(person));
      nodes.push(option);
    }
    const field = el("input", "pin");
    field.type = "text";
    field.inputMode = "email";
    field.placeholder = t("addAddress");
    field.setAttribute("aria-label", t("addAddress"));
    shield(field);
    field.addEventListener("keydown", e => {
      if (e.key === "Escape") {
        ui.pick.hidden = true;
      } else if (e.key === "Enter") {
        e.preventDefault();
        const email = field.value.trim();
        if (!/^[^\s<>@,;"]+@[^\s<>@,;"]+\.[^\s<>@,;"]+$/.test(email)) {
          field.classList.add("bad");
        } else if (!have.some(a => sameAddr(a, { email }))) {
          add({ name: "", email });
        } else {
          ui.pick.hidden = true;
        }
      }
    });
    field.addEventListener("input", () => field.classList.remove("bad"));
    nodes.push(field);
    ui.pick.replaceChildren(...nodes);
    ui.pick.hidden = false;
    field.focus();
  }

  /** Links open in the browser (or a compose window), never inside the message pane. */
  function onLinkClick(event) {
    const link = event.composedPath().find(node => node.tagName === "A" && node.hasAttribute?.("href"));
    if (!link) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const href = link.getAttribute("href");
    if (/^(https?:|mailto:)/i.test(href)) {
      port.postMessage({ t: "link", url: href });
    }
  }

  function autosize() {
    ui.input.style.height = "auto";
    ui.input.style.height = Math.min(ui.input.scrollHeight + 2, window.innerHeight * 0.4) + "px";
  }

  function setOriginal(value) {
    original = value;
    document.documentElement.classList.toggle("tb-chat-on", !original);
    ui.wrap.classList.toggle("original", original);
    ui.toggle.textContent = original ? t("showChat") : t("showOriginal");
    if (original) {
      window.scrollTo(0, 0);
    } else {
      applyStick();
    }
  }

  function leaveChat() {
    if (ui) {
      document.documentElement.classList.remove("tb-chat-on");
      ui.wrap.hidden = true;
    }
  }

  const nearBottom = () => window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 80;

  /**
   * Is the view still where we put it? False (and the hold is dropped) once
   * the reader has scrolled. Our own scrolling leaves the page where we put it;
   * the browser keeping things steady while text loads above moves the page but
   * not the held message.
   */
  function stillHeld() {
    if (!stick) {
      return false;
    }
    if (stick.y === undefined || Math.abs(window.scrollY - stick.y) <= 40) {
      return true;
    }
    const target = rows.get(stick.key);
    if (target && Math.abs(target.row.getBoundingClientRect().top - stick.top) <= 40) {
      stick.y = window.scrollY;
      return true;
    }
    stick = null;
    return false;
  }

  /** Put the view back on the message it is held on. */
  function applyStick() {
    if (original || !ui || !items.length || !stillHeld()) {
      return;
    }
    const target = rows.get(stick.key) || rows.get(items.at(-1).key);
    target.row.scrollIntoView({ block: stick.block });
    if (stick.block === "start") {
      window.scrollBy(0, -(ui.bar.offsetHeight + 8));
    }
    stick.top = target.row.getBoundingClientRect().top;
    stick.y = window.scrollY;
  }

  function onScroll() {
    hideQuote();
    if (!original) {
      updateJump();
      stillHeld();
    }
  }

  /** The arrow is there whenever the latest message is still below the screen. */
  function updateJump() {
    const last = items.length && rows.get(items.at(-1).key);
    const below = !!last && last.row.getBoundingClientRect().top > window.innerHeight - ui.jump.parentNode.offsetHeight - 20;
    ui.jump.hidden = !below;
    if (!below) {
      ui.jump.classList.remove("new");
      ui.jump.textContent = "↓";
    }
  }

  /** To the start of the latest message (which is the end of the chat unless that message is long). */
  function toLatest() {
    stick = { key: items.at(-1).key, block: "start" };
    applyStick();
    updateJump();
  }

  /**
   * Where a conversation opens: at the first unread message, at the message
   * that was picked if it is an older one, otherwise at the latest message.
   */
  function pickStick() {
    const unread = items.find(i => i.unread && !i.mine);
    if (unread) {
      return { key: unread.key, block: "start" };
    }
    const index = items.findIndex(i => i.current);
    // The first message is what a click on a collapsed thread displays: not a deliberate pick.
    return index > 0 && index < items.length - 2 ? { key: items[index].key, block: "center" } : { key: items.at(-1).key, block: "start" };
  }

  function dayLabel(date) {
    const startOf = d => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
    const now = new Date();
    const days = Math.round((startOf(date) - startOf(now)) / 86400000);
    if (days === 0 || days === -1) {
      const label = relFmt.format(days, "day");
      return label.charAt(0).toUpperCase() + label.slice(1);
    }
    return (date.getFullYear() === now.getFullYear() ? dayFmt : dayYearFmt).format(date);
  }

  function hue(text) {
    let h = 0;
    for (const ch of text) {
      h = (h * 31 + ch.codePointAt(0)) % 360;
    }
    return h;
  }

  function appendLinked(parent, text) {
    let last = 0;
    for (const m of text.matchAll(/\bhttps?:\/\/[^\s<>"']+/g)) {
      const url = m[0].replace(/[.,;:!?)\]]+$/, "");
      parent.append(text.slice(last, m.index));
      const a = el("a", null, url);
      a.href = url;
      parent.append(a);
      last = m.index + url.length;
    }
    parent.append(text.slice(last));
  }

  function fillText(textEl, body) {
    const lines = (body.text || t("emptyBody")).split("\n");
    for (let i = 0; i < lines.length; ) {
      const start = i;
      const quoted = /^\s*>/.test(lines[i]);
      while (i < lines.length && /^\s*>/.test(lines[i]) === quoted) {
        i++;
      }
      const chunk = lines.slice(start, i);
      if (!quoted) {
        appendLinked(textEl, chunk.join("\n") + (i < lines.length ? "\n" : ""));
        continue;
      }
      const quote = el("div", "quote");
      const inner = el("div");
      appendLinked(inner, chunk.map(l => l.replace(/^\s*>\s?/, "")).join("\n"));
      quote.append(inner);
      quote.title = t("quoteSourceTitle");
      quote.addEventListener("click", event => onQuoteClick(event, inner, quote.closest(".row")));
      if (chunk.length > 3 || inner.textContent.length > 280) {
        // Folded to its last lines: those are what the text below answers.
        quote.classList.add("folded");
        const more = el("button", "link more", t("showQuote"));
        more.type = "button";
        more.addEventListener("click", () => {
          quote.classList.remove("folded");
          more.remove();
        });
        textEl.append(more);
      }
      textEl.append(quote);
    }
    if (body.cut) {
      textEl.append("\n…");
    }
  }

  /** The mail's own HTML, already cleaned by the background page, in a shadow root of its own. */
  function fillHtml(textEl, body) {
    const box = el("div", "html");
    const root = box.attachShadow({ mode: "closed" });
    const own = el("style");
    own.textContent = body.css || "";
    const base = el("style");
    base.textContent = TBCHAT_HTML_CSS;
    const content = el("div", "m" + (body.styled ? " paper" : ""));
    const doc = new DOMParser().parseFromString(body.html, "text/html");
    for (const img of doc.querySelectorAll("img")) {
      const src = img.getAttribute("src") || "";
      if (/^cid:/i.test(src)) {
        const data = body.images?.[src.slice(4)];
        if (data) {
          img.setAttribute("src", data);
        } else {
          img.remove();
        }
      }
    }
    content.append(...doc.body.childNodes);
    for (const quote of content.querySelectorAll("blockquote[data-fold]")) {
      quote.classList.add("folded");
      const more = el("button", "qmore", t("showQuote"));
      more.type = "button";
      more.addEventListener("click", event => {
        event.stopPropagation();
        quote.classList.remove("folded");
        more.remove();
      });
      quote.before(more);
    }
    content.addEventListener("click", onLinkClick);
    content.addEventListener("click", event => {
      const quote = event.target.closest?.("blockquote");
      if (quote) {
        onQuoteClick(event, quote, box.closest(".row"));
      }
    });
    for (const quote of content.querySelectorAll("blockquote")) {
      quote.title = t("quoteSourceTitle");
    }
    root.append(own, base, content);
    textEl.append(box);
    return content;
  }

  function fillBody(entry, body) {
    entry.hasBody = true;
    entry.big = !!body.big;
    // Nothing could be read in the mail yet (the copy in Sent of a mail sent a moment
    // ago): the background looks again, and what is shown now gets replaced.
    entry.blank = !!body.blank;
    entry.parent = body.parent || "";
    entry.content = entry.textEl;
    entry.plain = null;
    watcher.unobserve(entry.row);
    entry.textEl.replaceChildren();
    entry.textEl.classList.remove("loading");
    entry.bubble.classList.toggle("rich", !!body.html);
    if (body.failed) {
      entry.textEl.classList.add("loading");
      entry.textEl.textContent = t("bodyFailed");
      entry.content = null;
    } else if (body.blank && !body.text) {
      entry.textEl.classList.add("loading");
      entry.textEl.textContent = t("loading");
      entry.content = null;
    } else if (body.big) {
      // Reading a mail with tens of megabytes of attachments freezes Thunderbird for seconds: only on request.
      const note = el("span", "big", t("bigMessage", formatSize(body.size)) + " ");
      const load = el("button", "link", t("bigLoad"));
      load.type = "button";
      load.addEventListener("click", () => {
        entry.textEl.textContent = t("loading");
        entry.textEl.classList.add("loading");
        port.postMessage({ t: "need", keys: [entry.item.key], force: true });
      });
      entry.textEl.append(note, load);
    } else if (body.html) {
      entry.content = fillHtml(entry.textEl, body);
    } else {
      fillText(entry.textEl, body);
    }
    if (hit?.key === entry.item.key && !entry.big && entry.content && Date.now() < hit.until) {
      markHit(entry);
    }
    entry.attsEl.replaceChildren();
    for (const att of body.atts || []) {
      const chip = el("button", "att");
      chip.type = "button";
      chip.append("📎 " + att.name + " ");
      chip.append(el("small", null, formatSize(att.size)));
      chip.title = att.name;
      chip.addEventListener("click", () => port.postMessage({ t: "attachment", key: entry.item.key, partName: att.partName }));
      entry.attsEl.append(chip);
    }
    entry.attsEl.hidden = !entry.attsEl.childElementCount;
  }

  function formatSize(bytes) {
    if (!(bytes > 0)) {
      return "";
    }
    const units = ["B", "KB", "MB", "GB"];
    let n = bytes;
    let u = 0;
    while (n >= 1024 && u < units.length - 1) {
      n /= 1024;
      u++;
    }
    return `${n >= 10 || u === 0 ? Math.round(n) : n.toFixed(1)} ${units[u]}`;
  }

  function makeRow(item) {
    const row = el("div", "row");
    row.dataset.key = item.key;
    const bubble = el("div", "bubble");
    const author = el("div", "author");
    const ref = el("button", "ref");
    ref.type = "button";
    ref.hidden = true;
    ref.addEventListener("click", () => jumpTo(rows.get(item.key)?.parent));
    const act = el("button", "act", "↩");
    act.type = "button";
    act.title = t("replyToThis");
    act.setAttribute("aria-label", t("replyToThis"));
    act.addEventListener("click", () => {
      setTarget(item.key, true);
      ui.input.focus();
    });
    const textEl = el("div", "text loading", t("loading"));
    const attsEl = el("div", "atts");
    attsEl.hidden = true;
    const meta = el("div", "meta");
    const open = el("button", "link", t("openMessage"));
    open.type = "button";
    open.addEventListener("click", () => port.postMessage({ t: "open", key: item.key }));
    const dot = el("span", "unread");
    dot.title = t("unread");
    const time = el("time");
    meta.append(open, dot, time);
    bubble.append(author, ref, textEl, attsEl, meta);
    row.append(bubble, act);
    return { row, bubble, author, ref, act, textEl, attsEl, open, dot, time, item, hasBody: false, blank: false, parent: "", content: null, plain: null };
  }

  function render(message) {
    if (!ui) {
      build();
    }
    const first = !items.length;
    const following = !first && (nearBottom() || stick?.key === items.at(-1).key);
    const known = new Set(items.map(i => i.key));
    items = message.items;
    ({ target, reply, custom, people } = message);
    ui.wrap.hidden = false;

    // One address can stand for several senders (a shared mailbox, several agents
    // behind one account): there the display name is what tells them apart.
    const namesAt = new Map();
    for (const { mine, from } of items) {
      if (!mine) {
        namesAt.set(from.email, (namesAt.get(from.email) || new Set()).add(from.name || ""));
      }
    }
    const sender = from => (namesAt.get(from.email)?.size > 1 ? `${from.name || ""}\n` : "") + (from.email || from.name);
    const nodes = [];
    let prev = null;
    for (const item of items) {
      let entry = rows.get(item.key);
      if (!entry) {
        entry = makeRow(item);
        rows.set(item.key, entry);
        watcher.observe(entry.row);
      }
      entry.item = item;
      const date = new Date(item.date);
      const newDay = !prev || new Date(prev.date).toDateString() !== date.toDateString();
      const sameSender = !!prev && (item.mine ? prev.mine : !prev.mine && sender(prev.from) === sender(item.from));
      const grouped = !newDay && sameSender && item.date - prev.date < 10 * 60000;
      if (newDay) {
        nodes.push(el("div", "day", dayLabel(date)));
      }
      entry.row.className = "row" + (item.mine ? " mine" : "") + (grouped ? "" : " first") + (item.current ? " current" : "") + (item.local ? " local" : "");
      entry.author.hidden = item.mine || grouped;
      entry.author.textContent = item.from.name || item.from.email;
      entry.author.title = item.from.email;
      entry.author.style.setProperty("--h", hue(sender(item.from)));
      entry.time.textContent = item.local ? t("sentJustNow") : timeFmt.format(date);
      entry.time.title = fullFmt.format(date);
      entry.dot.hidden = !item.unread || item.mine;
      entry.open.hidden = !!item.local;
      entry.act.hidden = !!item.local;
      if (item.body && (!entry.hasBody || entry.blank)) {
        fillBody(entry, item.body);
      }
      nodes.push(entry.row);
      prev = item;
    }
    for (const [key, entry] of [...rows]) {
      if (!items.some(i => i.key === key)) {
        watcher.unobserve(entry.row);
        rows.delete(key);
      }
    }
    ui.list.replaceChildren(...nodes);
    ui.count.textContent = message.hidden ? t("countHidden", String(items.length), String(message.hidden)) : t("count", String(items.length));
    ui.older.hidden = !message.incomplete;
    ui.older.disabled = message.searching;
    ui.older.textContent = message.searching ? t("searching") : t("searchOlder");
    ui.older.title = t("searchOlderTitle");
    renderRefs();
    renderTarget();
    const shown = JSON.stringify([reply, custom]);
    if (ui.to.dataset.shown !== shown) {
      ui.to.dataset.shown = shown;
      renderRecipients();
    }

    ui.from.replaceChildren(
      ...message.identities.map(identity => {
        const option = el("option", null, identity.label);
        option.value = identity.id;
        return option;
      })
    );
    ui.from.value = message.from;
    ui.from.hidden = message.identities.length < 2;

    if (first) {
      if (message.draft) {
        ui.input.value = message.draft;
        autosize();
      }
      stick = pickStick();
      setOriginal(false);
    } else if (items.some(i => !known.has(i.key))) {
      const newest = items.at(-1);
      if (!known.has(newest.key) && (following || newest.mine)) {
        toLatest();
      } else if (!known.has(newest.key)) {
        ui.jump.hidden = false;
        ui.jump.classList.add("new");
        ui.jump.textContent = t("newBelow");
      } else {
        applyStick(); // earlier messages were found: stay where we were
      }
    }
    updateJump();
    reportSeen();
  }

  function reportSeen() {
    if (ui && !ui.wrap.hidden && !original && document.visibilityState === "visible" && items.some(i => i.unread)) {
      port.postMessage({ t: "seen" });
    }
  }

  function submit() {
    const text = ui.input.value.trim();
    if (!text || sending) {
      return;
    }
    sending = true;
    ui.err.textContent = "";
    ui.input.disabled = ui.send.disabled = true;
    ui.send.textContent = t("sending");
    port.postMessage({ t: "send", text });
  }

  function sendDone(error) {
    sending = false;
    ui.input.disabled = ui.send.disabled = false;
    ui.send.textContent = t("send");
    if (error) {
      ui.err.textContent = t("sendFailed", error);
    } else {
      ui.input.value = "";
      autosize();
    }
    ui.input.focus();
  }

  port.onMessage.addListener(message => {
    if (message.t === "thread") {
      render(message);
    } else if (message.t === "single") {
      leaveChat();
    } else if (message.t === "body") {
      const entry = rows.get(message.key);
      if (entry && (!entry.hasBody || entry.big || entry.blank)) {
        fillBody(entry, message.body);
        renderRefs();
        renderTarget();
        applyStick();
      }
    } else if (message.t === "found") {
      if (hit?.find === message.id) {
        const needles = hit.needles;
        hit = null;
        if (message.key && rows.has(message.key)) {
          jumpTo(message.key, needles);
        } else {
          showToast(t("quoteSourceNotFound"));
        }
      }
    } else if (message.t === "sent") {
      sendDone(null);
    } else if (message.t === "sendError") {
      sendDone(message.error);
    }
  });
  port.postMessage({ t: "hello" });
})();
