"""Regression run against a fresh test profile: python3 test/all.py <workdir>"""
import glob, shutil, sys, time
sys.path.insert(0, "test")
from h import *
W = sys.argv[1]
tb = TB()

# A local web server that records every request: the chat must never cause one.
import threading, http.server
remote_hits = []
class _Record(http.server.BaseHTTPRequestHandler):
    def do_GET(self):
        remote_hits.append(self.path); self.send_response(200); self.send_header("Content-Type", "image/png"); self.end_headers()
    def log_message(self, *a): pass
threading.Thread(target=http.server.ThreadingHTTPServer(("127.0.0.1", 11180), _Record).serve_forever, daemon=True).start()
ok = True
def check(name, cond, detail=""):
    global ok
    ok &= bool(cond)
    print(("PASS " if cond else "FAIL ") + name + (("  -- " + str(detail)) if detail and not cond else ""))

tb.parse_folders()
tb.install(glob.glob("dist/*.xpi")[0]); time.sleep(1.5)
tb.open_folder(INBOX)

tb.select("n1@shop.example"); time.sleep(1.5)
check("single HTML newsletter stays native", tb.chat(wait=False) is None and "Скидки" in tb.native()["text"])
tb.select("x1@other.example"); time.sleep(1.5)
check("same subject, unrelated References: not merged", tb.chat(wait=False) is None)

tb.select("a4@example.test")
c = tb.chat()
tb.js("""msgBrowser().contentWindow.scrollTo(0, 1e7); await sleep(900);""")  # text is loaded for what is on screen
c = tb.chat()
texts = [r["text"] for r in c["rows"]] if c else []
check("HTML mails shown as HTML, plain ones as text", c and [r["html"] for r in c["rows"]] == [False, False, True, True, False], c and [r["html"] for r in c["rows"]])
check("thread of 5 from Inbox + Sent", c and len(c["rows"]) == 5, c)
check("quotes, attributions and signatures removed", texts == [
    "Пётр, добрый день!\nКогда сможете подтвердить поставку? Нам нужно 12 стоек и два коммутатора.\nПодробности тут: https://example.test/order/4412\nС уважением,\nАнна",
    "Анна, здравствуйте.\nПодтверждаю, отгрузим в четверг.",
    "Отлично, спасибо! Добавила Бориса — он примет груз на складе.",
    "Hi all,\nThe dock is free on Thursday after 14:00. Waybill template attached.\nBoris",
    "Борис, принято: приедем в четверг к 14:30.\nМашина одна, номер пришлю утром."], texts)
check("own messages on the right", [("mine" in r["cls"]) for r in c["rows"]] == [False, True, False, False, True])
check("attachment chip", c["rows"][3]["atts"] == ["📎 waybill-template.pdf 2.9 KB"], c["rows"][3]["atts"])
check("reply-all recipients", c["to"] == "Reply to: Анна Петрова, Boris Smith", c["to"])
check("no 'search older' link when nothing is missing", tb.js("return chatRoot().querySelector('.bar .link').hidden;"))
time.sleep(2.5)
check("shown messages get marked read", not any(r["unread"] for r in tb.chat()["rows"]))

before = tb.js("return pane.gFolder.getTotalMessages(false);")
tb.js("""msgBrowser().focus(); chatRoot().querySelector("textarea").focus();""")
tb.m.cmd("WebDriver:PerformActions", {"actions": [{"type": "key", "id": "kb", "actions": sum(([{"type": "keyDown", "value": ch}, {"type": "keyUp", "value": ch}] for ch in "ajm r1"), [])}]})
time.sleep(0.8)
check("typing does not trigger Thunderbird shortcuts", tb.chat(wait=False)["input"] == "ajm r1" and tb.js("return pane.gFolder.getTotalMessages(false);") == before)
tb.js("""const ta = chatRoot().querySelector("textarea"); ta.value = ""; ta.dispatchEvent(new Event("input"));""")

tb.js("""chatRoot().querySelector(".bar .btn.small").click(); await sleep(300);""")
n = tb.native()
check("'Original message' shows the untouched mail", not n["chatOn"] and n["text"].startswith("Hi all,"))
tb.js("""chatRoot().querySelector(".bar .btn.small").click(); await sleep(300);""")
check("and back to chat", tb.native()["chatOn"])

# live arrival over POP3
tb.js("""
  const li = Cc["@mozilla.org/login-manager/loginInfo;1"].createInstance(Ci.nsILoginInfo);
  li.init("mailbox://127.0.0.1", null, "mailbox://127.0.0.1", "me", "secret", "", "");
  try { await Services.logins.addLoginAsync(li); } catch (e) {}
""")
shutil.copy(W + "/spool-hold/a6.eml", W + "/spool/a6.eml")
t0 = time.time()
tb.js("""const server = MailServices.accounts.getAccount("account1").incomingServer;
  server.getNewMessages(server.rootFolder.getFolderWithFlags(Ci.nsMsgFolderFlags.Inbox), top.msgWindow, null);""")
for i in range(100):
    c = tb.chat(wait=False)
    if c and len(c["rows"]) == 6: break
    time.sleep(0.1)
took = time.time() - t0
pill = tb.js("""const p = chatRoot().querySelector(".jump"); const shown = !p.hidden && p.classList.contains("new"); if (shown) p.click(); await sleep(500); return shown;""")
c = tb.chat()
check("new mail appears in the open chat by itself (%.1fs)" % took,
      c and len(c["rows"]) == 6 and c["rows"][-1]["text"] == "Коллеги, груз получен, всё в порядке. Спасибо!", c and c["rows"][-1])
check("reader was not at the end: 'new message' button instead of a jump", pill and c["rows"][-1]["visible"], pill)
check("selection in the message list untouched", tb.js("return pane.gDBView.hdrForFirstSelectedMessage.messageId;") == "a4@example.test")

# quick reply
tb.js("""const root = chatRoot(); const ta = root.querySelector("textarea");
  ta.value = "Спасибо, закрываем заказ.\\nДо связи!"; ta.dispatchEvent(new Event("input")); root.querySelector(".btn.send").click();""")
t0 = time.time()
for i in range(150):
    c = tb.chat(wait=False)
    if c and len(c["rows"]) == 7: break
    time.sleep(0.1)
check("reply shows up in the chat (%.1fs)" % (time.time() - t0), c and len(c["rows"]) == 7 and "mine" in c["rows"][-1]["cls"] and c["rows"][-1]["text"] == "Спасибо, закрываем заказ.\nДо связи!" and c["input"] == "" and c["err"] == "", c)
out = sorted(glob.glob(W + "/out/*.eml"))
raw = open(out[-1], "rb").read().decode("utf-8", "replace").replace("\r\n ", " ") if out else ""
check("exactly one mail sent, to both participants", len(out) == 1 and "X-Test-Rcpt: <anna@example.test>, <boris@corp.example>" in raw, raw[:200])
check("sent from the account the conversation is in", "From: Peter Test <me@example.test>" in raw and c["from"] == "me@example.test", (c["from"], [l for l in raw.split("\r\n") if l.startswith("From:")]))
check("threading headers set", "In-Reply-To: <a6@example.test>" in raw and "<a5@example.test> <a6@example.test>" in raw)
import base64, re as _re
def decoded(raw):
    """The message with base64 text parts decoded, so the body can be searched."""
    out = raw
    for block in _re.findall(r"Content-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)", raw):
        try: out += "\n" + base64.b64decode(block).decode("utf-8", "replace")
        except Exception: pass
    return out
body = decoded(raw)
check("quick reply carries the text and the signature, not the quoted message",
      "Спасибо, закрываем заказ." in body and "До связи!" in body and "Peter Test, signature" in body and "груз получен" not in body and "wrote:" not in body and len(raw) < 3000,
      (len(raw), [k for k in ("Спасибо, закрываем заказ.", "Peter Test, signature", "груз получен", "wrote:") if k in body]))
time.sleep(4)
c = tb.chat(wait=False)
check("local copy replaced by the one from Sent, no duplicate", c and len(c["rows"]) == 7 and "local" not in c["rows"][-1]["cls"], c and c["rows"][-1])
check("compose window closed", tb.js("return [...Services.wm.getEnumerator(null)].length;") == 1)

# the incoming mail names the other account's address first, the other account is the default one
tb.select("g3@agents.example")
c = tb.chat()
check("sender: this account's address, although the mail was also sent to the other one", c and len(c["rows"]) == 3 and c["from"] == "me@example.test", c and (len(c["rows"]), c["from"]))
def quick_reply(text):
    n = len(glob.glob(W + "/out/*.eml"))
    tb.js("""const root = chatRoot(); const ta = root.querySelector("textarea"); ta.value = arguments[0]; ta.dispatchEvent(new Event("input")); root.querySelector(".btn.send").click();""", text)
    for i in range(150):
        out = sorted(glob.glob(W + "/out/*.eml"))
        if len(out) > n: break
        time.sleep(0.1)
    time.sleep(1.5)
    return open(out[-1], "rb").read().decode("utf-8", "replace").replace("\r\n ", " ") if len(out) > n else ""
raw = quick_reply("Жду.")
check("sender: quick reply leaves from it", "From: Peter Test <me@example.test>" in raw and "X-Test-Rcpt: <bot@agents.example>" in raw, [l for l in raw.split("\r\n") if l.startswith(("From:", "X-Test", "To:", "Cc:"))])
tb.js("""const f = chatRoot().querySelector(".from"); f.value = [...f.options].find(o => o.textContent == "me2@work.example").value; f.dispatchEvent(new Event("change")); await sleep(300);""")
raw = quick_reply("А это с рабочего.")
check("sender: the 'From' box overrides it", "From: Peter Work <me2@work.example>" in raw, [l for l in raw.split("\r\n") if l.startswith("From:")])
check("compose windows closed", tb.js("return [...Services.wm.getEnumerator(null)].length;") == 1)

# select text in a bubble -> "Quote" -> the reply carries it as a real quote
tb.select("j5@agents.example"); c = tb.chat()
r = tb.js("""
  const root = chatRoot(), win = msgBrowser().contentWindow;
  const text = root.querySelectorAll(".row")[2].querySelector(".text");
  const range = win.document.createRange(); range.selectNodeContents(text);
  const sel = win.getSelection(); sel.removeAllRanges(); sel.addRange(range);
  const rect = text.getBoundingClientRect();
  text.dispatchEvent(new win.MouseEvent("mouseup", { bubbles: true, composed: true, clientX: rect.left + 20, clientY: rect.top + 5 }));
  await sleep(250);
  const pill = root.querySelector(".qpill"), shown = !pill.hidden, box = pill.getBoundingClientRect();
  pill.click(); await sleep(250);
  return { shown, inView: box.top > 0 && box.bottom < win.innerHeight, hiddenAfter: pill.hidden, input: root.querySelector("textarea").value, sel: String(win.getSelection()) };""")
check("quote: selecting text in a message offers 'Quote', which puts it into the reply",
      r["shown"] and r["inView"] and r["hiddenAfter"] and r["input"] == "> Тесты ещё идут.\n" and r["sel"] == "", r)
raw = quick_reply(r["input"] + "Понял, жду.")
body = decoded(raw)
check("quote: the mail carries a real quote, not a typed '>'", "> Тесты ещё идут." in body and " > Тесты" not in body and "Понял, жду." in body, body[-300:])
check("quote: the reply answers the message the piece was taken from", "In-Reply-To: <j3@agents.example>" in raw, [l for l in raw.split("\r\n") if l.startswith("In-Reply-To")])
check("quote: sent as plain text with the quote mark at the start of the line", "\n> Тесты ещё идут.\r\nПонял, жду." in body.replace("\r\n>", "\n>") and "text/html" not in raw, body[-300:])
time.sleep(4)
info = tb.js("""const row = [...chatRoot().querySelectorAll(".row")].at(-1);
  return { quotes: [...row.querySelectorAll(".quote")].map(q => q.textContent), text: row.querySelector(".text").textContent, local: row.className.includes("local") };""")
check("quote: shown as a quote in the chat, also after the copy from Sent arrives", info["quotes"] == ["Тесты ещё идут."] and "Понял, жду." in info["text"] and not info["local"], info)

# A held Backspace or Delete: Thunderbird cancels the repeats wherever a message is displayed
tb.select("g3@agents.example"); tb.chat()
r = tb.js("""
  const root = chatRoot(), b = msgBrowser(), win = b.contentWindow, ta = root.querySelector("textarea");
  window.focus(); b.focus(); ta.focus();
  let inputs = 0; ta.addEventListener("input", () => inputs++);
  const tip = Cc["@mozilla.org/text-input-processor;1"].createInstance(Ci.nsITextInputProcessor);
  tip.beginInputTransactionForTests(window);
  const key = (key, repeat) => new KeyboardEvent("", { key, code: key == "Control" ? "ControlLeft" : key, keyCode: KeyboardEvent["DOM_VK_" + { Backspace: "BACK_SPACE", Delete: "DELETE", Control: "CONTROL" }[key]], repeat });
  const hold = (name, times) => { tip.keydown(key(name, false)); for (let i = 1; i < times; i++) tip.keydown(key(name, true)); tip.keyup(key(name, false)); };
  const repeats = (name, times) => { for (let i = 0; i < times; i++) tip.keydown(key(name, true)); tip.keyup(key(name, false)); };
  const out = {};
  ta.value = "abcdefghij"; ta.setSelectionRange(10, 10); hold("Backspace", 5); out.back = ta.value;
  ta.setSelectionRange(0, 0); hold("Delete", 3); out.del = ta.value; out.inputs = inputs;
  ta.setSelectionRange(1, 1); win.document.execCommand("undo"); out.undo = ta.value;
  ta.value = "раз, два три"; ta.setSelectionRange(12, 12);
  // (only the repeats: what the first press of Ctrl+Backspace does is up to the desktop's key bindings)
  tip.keydown(key("Control", false)); repeats("Backspace", 3); out.words = ta.value;
  ta.value = "раз, два три"; ta.setSelectionRange(0, 0); repeats("Delete", 2); tip.keyup(key("Control", false)); out.wordsForward = ta.value;
  ta.value = ""; ta.dispatchEvent(new win.Event("input"));
  return out;""")
check("typing: a held Backspace or Delete keeps erasing, and what it erased comes back with undo",
      r["back"] == "abcde" and r["del"] == "de" and r["inputs"] == 8 and r["undo"] == "abcde", r)
check("typing: held with Ctrl they erase word by word", r["words"] == "раз" and r["wordsForward"] == " два три", r)

# A reply that leaves as plain text + HTML comes back as an HTML bubble: the line breaks
# and the indentation Thunderbird puts into the HTML source must not show in it.
tb.js('Services.prefs.setIntPref("mail.default_send_format", 3);')
raw = quick_reply("Первый абзац, такой длинный, что Thunderbird переносит его в исходнике письма: слова слова слова слова слова слова слова слова слова слова.\n\nВторой абзац.")
tb.js('Services.prefs.clearUserPref("mail.default_send_format");')
time.sleep(4)
r = tb.js("""
  const row = [...chatRoot().querySelectorAll(".row")].at(-1), html = row.querySelector(".html");
  const m = html && html.openOrClosedShadowRoot.querySelector(".m");
  if (!m) return { html: false, cls: row.className };
  const kids = [...m.children].map(k => k.getBoundingClientRect()), line = parseFloat(msgBrowser().contentWindow.getComputedStyle(m).lineHeight);
  const out = { html: true, local: row.className.includes("local"), kids: kids.length, gap: (kids.at(-1).top - kids[0].bottom) / line, source: m.innerHTML.includes("\\n") };
  // the first paragraph is as tall as it is without the line breaks of the source
  const first = m.firstElementChild; out.asSent = first.getBoundingClientRect().height;
  first.textContent = first.textContent.replace(/\\s+/g, " "); out.joined = first.getBoundingClientRect().height;
  return out;""")
check("HTML bubble: the reply was sent as plain text + HTML and is shown from its HTML part",
      "multipart/alternative" in raw and r["html"] and not r["local"] and r["kids"] == 3 and r["source"], (r, [l for l in raw.split("\r\n") if l.startswith("Content-Type")]))
check("HTML bubble: one empty line between the paragraphs, no line breaks from the HTML source",
      r["html"] and 0.9 < r["gap"] < 1.2 and r["asSent"] == r["joined"], r)

# A group conversation: which message a message answers, quotes that lead to their source,
# a reply to a picked message, recipients chosen in the chat
tb.select("k5@example.test"); tb.chat(); time.sleep(1); c = tb.chat()
check("answers: a line above a message that answers an earlier one, none when it answers the one right before",
      c and [bool(r["ref"]) for r in c["rows"]] == [False, False, True, True, False] and c["rows"][2]["ref"].startswith("↩ Анна Петрова Коллеги, нужно")
      and c["rows"][3]["ref"].startswith("↩ Boris Smith Я за двенадцатое"), c and [r["ref"] for r in c["rows"]])
check("recipients: everyone on the newest message, its sender first", c["to"] == "Reply to: Boris Smith, Анна Петрова, Clara Jones, Dan Brown" and c["target"] is None, (c["to"], c["target"]))
r = tb.js("""
  const root = chatRoot(), rows = [...root.querySelectorAll(".row")], win = msgBrowser().contentWindow;
  rows[3].querySelector(".ref").click(); await sleep(300);
  const box = rows[1].getBoundingClientRect();
  return { flash: rows.map(r => r.hasAttribute("data-flash")), inView: box.top >= 0 && box.bottom <= win.innerHeight };""")
check("answers: a click on the line goes to the answered message and makes it stand out", r["flash"] == [False, True, False, False, False] and r["inView"], r)
r = tb.js("""
  const root = chatRoot(), rows = [...root.querySelectorAll(".row")];
  const inner = i => rows[i].querySelector(".html").openOrClosedShadowRoot.querySelector(".m");
  const quotes = inner(3).querySelectorAll("blockquote"), before = inner(1).textContent;
  await sleep(2400);
  quotes[0].click(); await sleep(700);
  const out = { marks: [...inner(1).querySelectorAll("mark.hit")].map(x => x.textContent), flash: rows.map(r => r.hasAttribute("data-flash")), toast0: !root.querySelector(".toast").hidden };
  await sleep(3600);
  out.left = inner(1).querySelectorAll("mark").length; out.same = inner(1).textContent == before && inner(1).querySelectorAll("div").length == 3;
  quotes[1].click(); await sleep(700);
  out.toast = root.querySelector(".toast").hidden ? "" : root.querySelector(".toast").textContent;
  out.flash2 = rows.some(r => r.hasAttribute("data-flash"));
  rows[4].querySelector(".quote").click(); await sleep(700);
  out.plain = [...rows[0].querySelectorAll("mark.hit")].map(x => x.textContent); out.flash3 = rows.map(r => r.hasAttribute("data-flash"));
  return out;""")
check("quotes: a click on a quote goes to the message the words are from and lights them up there",
      r["marks"] == ["склад будет готов только к десятому числу"] and r["flash"] == [False, True, False, False, False] and not r["toast0"], r)
check("quotes: the highlight goes away and leaves the message as it was", r["left"] == 0 and r["same"], r)
check("quotes: words that no message of the conversation says: a note, nothing moves", r["toast"].startswith("The quoted text was not found") and not r["flash2"], r)
check("quotes: the same for a quote in a plain-text message", r["plain"] == ["Бюджет на рекламу пока триста тысяч."] and r["flash3"][0], r)

r = tb.js("""
  const root = chatRoot(), chips = () => [...root.querySelectorAll(".to .chip")];
  const drop = name => chips().find(c => c.textContent.startsWith(name)).querySelector(".cx").click();
  drop("Dan Brown"); await sleep(400); drop("Clara Jones"); await sleep(400);
  const out = { left: chips().map(c => c.querySelector("span").textContent), reset: !!root.querySelector(".creset") };
  root.querySelector(".cadd").click(); await sleep(200);
  out.options = [...root.querySelectorAll(".pick .popt")].map(o => o.textContent);
  [...root.querySelectorAll(".pick .popt")].find(o => o.textContent.startsWith("Clara")).click(); await sleep(400);
  root.querySelector(".cadd").click(); await sleep(200);
  const field = root.querySelector(".pick .pin");
  const enter = () => field.dispatchEvent(new (msgBrowser().contentWindow.KeyboardEvent)("keydown", { key: "Enter", bubbles: true, cancelable: true }));
  field.value = "not an address"; enter(); out.bad = field.classList.contains("bad") && !root.querySelector(".pick").hidden;
  field.value = "eve@new.example"; enter(); await sleep(400);
  out.chips = chips().map(c => (c.classList.contains("copy") ? "cc " : "") + c.querySelector("span").textContent); out.closed = root.querySelector(".pick").hidden;
  return out;""")
check("recipients: a cross takes a recipient off the reply", r["left"] == ["Boris Smith", "Анна Петрова"] and r["reset"], r)
check("recipients: '+' offers the others of the conversation and takes a typed address",
      r["options"] == ["Clara Jones clara@corp.example", "Dan Brown dan@corp.example"] and r["bad"] and r["closed"]
      and r["chips"] == ["Boris Smith", "Clara Jones", "eve@new.example", "cc Анна Петрова"], r)
def rcpt(raw):
    return sorted(_re.findall(r"<([^>]+)>", next((l for l in raw.split("\r\n") if l.startswith("X-Test-Rcpt:")), "")))
raw = quick_reply("Отвечаю не всем.")
check("recipients: the reply goes to the chosen ones only, and answers the newest message",
      rcpt(raw) == ["anna@example.test", "boris@corp.example", "clara@corp.example", "eve@new.example"] and "In-Reply-To: <k5@example.test>" in raw and "dan@corp.example" not in raw,
      (rcpt(raw), [l for l in raw.split("\r\n") if l.startswith(("To:", "Cc:", "In-Reply-To"))]))
time.sleep(4)

# the arrow next to a message: the reply answers that message and quotes all of it
tb.js("""const root = chatRoot(); root.querySelectorAll(".row")[1].querySelector(".act").click(); await sleep(600);""")
c = tb.chat()
check("reply to a message: the arrow next to it makes the reply answer it, with the recipients of that message",
      c and (c["target"] or "").startswith("↩ Boris Smith Я за двенадцатое") and c["to"] == "Reply to: Boris Smith, Анна Петрова, Clara Jones, Dan Brown", c and (c["target"], c["to"]))
tb.select("j5@agents.example"); tb.chat(); tb.select("k5@example.test"); tb.chat(); time.sleep(0.5); c = tb.chat()
check("reply to a message: the choice is still there after looking at another conversation", c and (c["target"] or "").startswith("↩ Boris Smith"), c and c["target"])
r = tb.js("""
  const root = chatRoot();
  root.querySelector(".tx").click(); await sleep(500);
  const cancelled = root.querySelector(".target").hidden;
  root.querySelectorAll(".row")[0].querySelector(".act").click(); await sleep(600);
  return { cancelled, note: root.querySelector(".target").dataset.note, full: root.querySelector(".target").classList.contains("full") };""")
c = tb.chat()
check("reply to a message: the cross goes back to the newest message; another message can be picked",
      r["cancelled"] and r["full"] and r["note"] == "with the full quote" and (c["target"] or "").startswith("↩ Анна Петрова Коллеги") and c["to"] == "Reply to: Анна Петрова, Boris Smith, Clara Jones, Dan Brown", (r, c["target"], c["to"]))
raw = quick_reply("Тогда двенадцатое.")
body = decoded(raw)
check("reply to a message: the mail answers that message and quotes all of it below the text",
      "In-Reply-To: <k1@example.test>" in raw and "Тогда двенадцатое." in body and "> Бюджет на рекламу пока триста тысяч." in body
      and body.index("Тогда двенадцатое.") < body.index("> Коллеги, нужно выбрать дату запуска.") and rcpt(raw) == ["anna@example.test", "boris@corp.example", "clara@corp.example", "dan@corp.example"],
      (rcpt(raw), [l for l in raw.split("\r\n") if l.startswith("In-Reply-To")], body[-500:]))
c = tb.chat(wait=False)
check("reply to a message: shown at once with what it answers", c and c["rows"][-1]["ref"].startswith("↩ Анна Петрова Коллеги") and c["rows"][-1]["text"] == "Тогда двенадцатое.", c and c["rows"][-1])
time.sleep(4)
c = tb.chat()
last = c["rows"][-1]
check("reply to a message: the copy from Sent shows what it answers and the text without the quote; the choice is gone",
      last["ref"].startswith("↩ Анна Петрова Коллеги") and last["text"] == "Тогда двенадцатое." and "local" not in last["cls"] and c["target"] is None and len(c["rows"]) == 7, (last, c["target"], len(c["rows"])))
# the same when the account sends plain text + HTML: the bubble is made from the HTML part
tb.js('Services.prefs.setIntPref("mail.default_send_format", 3);')
tb.js("""const root = chatRoot(); root.querySelectorAll(".row")[1].querySelector(".act").click(); await sleep(600);""")
raw = quick_reply("Склад подождёт.\n\nВторой абзац ответа.")
tb.js('Services.prefs.clearUserPref("mail.default_send_format");')
time.sleep(4)
c = tb.chat()
last = c["rows"][-1]
check("reply to a message: as plain text + HTML it carries the quote in both parts and shows without it",
      "multipart/alternative" in raw and "In-Reply-To: <k2@example.test>" in raw and raw.count("склад будет готов только к десятому") >= 2 and "blockquote" in raw
      and last["html"] and last["text"] == "Склад подождёт.\nВторой абзац ответа." and last["ref"].startswith("↩ Boris Smith Я за двенадцатое"),
      (last, [l for l in raw.split("\r\n") if l.startswith(("In-Reply-To", "Content-Type"))], raw.count("склад будет готов только к десятому")))

# "Open in standard view" on a bubble: a tab with the plain message
tb.select("a4@example.test"); tb.chat()
r = tb.js("""
  const before = tabmail.tabInfo.length;
  chatRoot().querySelectorAll(".row")[2].querySelector(".meta .link").click();
  await until(() => tabmail.tabInfo.length > before, 5000); await sleep(1800);
  const tab = tabmail.currentTabInfo; const b = tab.chromeBrowser.contentWindow.getMessagePaneBrowser(); const doc = b.contentDocument;
  const out = { mode: tab.mode.name, chatOn: doc.documentElement.classList.contains("tb-chat-on"), text: doc.body.innerText.trim().slice(0, 30) };
  tabmail.closeTab(tab); await sleep(300);
  return out;""")
check("'Open in standard view' shows the plain message in a tab", r["mode"] == "mailMessageTab" and not r["chatOn"] and r["text"].startswith("Отлично, спасибо"), r)

# a reply written between the quotes
tb.select("i1@agents.example")
c = tb.chat()
r = tb.js("""const inner = [...chatRoot().querySelectorAll(".row")].at(-1).querySelector(".html").openOrClosedShadowRoot;
  const quotes = [...inner.querySelectorAll("blockquote")];
  return { quotes: quotes.length, folded: quotes.map(q => q.classList.contains("folded")), header: !!inner.querySelector(".moz-cite-prefix, #rwhHeaders, .moz-signature"),
           styled: quotes.map(q => q.hasAttribute("style")), border: inner.ownerDocument.defaultView.getComputedStyle(quotes[0]).borderLeftWidth,
           firstHeight: Math.round(quotes[0].getBoundingClientRect().height), text: inner.querySelector(".m").innerText.replace(/\\s+/g, " ").trim() };""")
check("inline reply: comments kept, even one ending with a colon; last quote and header box gone",
      c and len(c["rows"]) == 2 and "А сколько это займёт времени:" in r["text"] and "Здесь согласен." in r["text"] and "остаток исходного" not in r["text"] and not r["header"] and "Subject:" not in r["text"], r)
check("inline reply: quotes look like quotes, the long one folded to its last lines", r["quotes"] == 2 and r["folded"] == [True, False] and r["styled"] == [False, False] and r["border"] == "3px" and r["firstHeight"] < 80, r)
r2 = tb.js("""const inner = [...chatRoot().querySelectorAll(".row")].at(-1).querySelector(".html").openOrClosedShadowRoot;
  inner.querySelector(".qmore").click(); await sleep(200); const q = inner.querySelector("blockquote");
  return [q.classList.contains("folded"), Math.round(q.getBoundingClientRect().height), !!inner.querySelector(".qmore")];""")
check("inline reply: 'show the whole quote' unfolds it", r2[0] is False and r2[1] > 120 and not r2[2], r2)

tb.select("j5@agents.example"); c = tb.chat()
hues = tb.js("""return [...chatRoot().querySelectorAll(".row .author")].map(a => a.style.getPropertyValue("--h"));""")
check("one address, several senders: each change of sender shows the name, in its own colour",
      c and [r["author"] for r in c["rows"]][:5] == ["", "Alpha Agent", "Beta Agent", "", "Alpha Agent"] and hues[1] == hues[4] != hues[2],
      (c and [r["author"] for r in c["rows"]], hues))

# collapsed thread
tb.open_folder(INBOX, threaded=True)
r = tb.js("""
  pane.gDBView.doCommand(Ci.nsMsgViewCommandType.collapseAll); await sleep(200);
  const idx = pane.gDBView.findIndexOfMsgHdr(pane.gFolder.msgDatabase.getMsgHdrForMessageID("c1@example.test"), false);
  pane.threadTree.selectedIndex = idx; const n = pane.gDBView.numSelected; await sleep(1500);
  return [n, pane.gDBView.numSelected, pane.gDBView.hdrForFirstSelectedMessage.messageId];""")
c = tb.chat()
check("click on a collapsed thread opens it as chat", r == [2, 1, "c1@example.test"] and c and len(c["rows"]) == 3, (r, c))

# the long bot conversation: "[EXT]" in front of "RE:", 120 messages, last ones unread
t0 = time.time()
r = tb.js("""
  const idx = pane.gDBView.findIndexOfMsgHdr(pane.gFolder.msgDatabase.getMsgHdrForMessageID("e0@agents.example"), false);
  const rows = pane.gDBView.rowCount, first = pane.threadTree.getFirstVisibleIndex();
  pane.threadTree.selectedIndex = idx; const n = pane.gDBView.numSelected;
  await until(() => pane.gDBView.numSelected == 1, 5000);
  return [n, pane.gDBView.hdrForFirstSelectedMessage.messageId, idx == pane.threadTree.selectedIndex];""")
c = tb.chat()
took = time.time() - t0
check("long thread: click selects its first message, the list does not jump", r[1] == "e0@agents.example" and r[2] and r[0] > 100, r)
check("long thread: all 120 messages, mine from Sent included (%.1fs)" % took,
      c and len(c["rows"]) == 120 and sum("mine" in x["cls"] for x in c["rows"]) == 13 and c["count"].endswith(" 120"), c and (len(c["rows"]), c["count"]))
check("long thread: opens at the first unread message", c and 0 <= c["rows"][95]["top"] < 140 and not c["rows"][-1]["visible"], c and (c["rows"][95]["top"], c["rows"][-1]["top"], c["scroll"]))
loaded = sum(x["loaded"] for x in c["rows"]) if c else 0
check("long thread: bodies loaded only around the visible part (%d of 120)" % loaded, 3 <= loaded < 60, loaded)
check("long thread: quote and 'wrote:' line trimmed from HTML", c and c["rows"][96]["text"] == "Алерт 96: цена 1096 ₽, подробности здесь.", c and repr(c["rows"][96]["text"]))
tb.js("""msgBrowser().contentWindow.scrollTo(0, 0); await sleep(1200);""")
c2 = tb.chat()
check("long thread: scrolling up loads earlier messages", c2 and c2["rows"][0]["loaded"] and c2["rows"][0]["text"].startswith("Алерт 0"), c2 and c2["rows"][0])
r = tb.js("""
  const rows = [...chatRoot().querySelectorAll(".row")]; rows[115].scrollIntoView({ block: "center" }); await sleep(1200);
  const big = !!rows[115].querySelector(".big"); const before = rows[115].querySelector(".text").textContent.length;
  rows[115].querySelector(".text .link").click(); await sleep(2500);
  return { big, before, after: rows[115].querySelector(".text").textContent.length, chip: rows[115].querySelectorAll(".att").length };""")
check("large message: text only on request, then loads", r["big"] and r["before"] < 200 and r["after"] > 500 and r["chip"] == 1, r)
r = tb.js("""
  const jump = chatRoot().querySelector(".jump"); const shownAtTop = !jump.hidden;
  jump.click(); await sleep(900);
  const rows = [...chatRoot().querySelectorAll(".row")]; const top = Math.round(rows.at(-1).getBoundingClientRect().top);
  return { shownAtTop, lastTop: top, hiddenAfter: jump.hidden, lastLoaded: !rows.at(-1).querySelector(".text.loading") };""")
check("arrow: shown while the latest message is below, jumps to its start", r["shownAtTop"] and 0 <= r["lastTop"] < 140 and r["hiddenAfter"] and r["lastLoaded"], r)
tb.js("""pane.gDBView.doCommand(Ci.nsMsgViewCommandType.collapseAll); await sleep(300);""")

# rich HTML
tb.open_folder(INBOX)
tb.bg("window.__opened = []; browser.windows.openDefaultBrowser = async url => { window.__opened.push(url); };")
tb.select("h1@example.test")
c = tb.chat()
info = tb.js("""
  const root = chatRoot(); const box = root.querySelector(".row .html"); const inner = box.openOrClosedShadowRoot;
  const win = msgBrowser().contentWindow;
  const imgs = [...inner.querySelectorAll("img")].map(i => (i.getAttribute("src") || "").slice(0, 22));
  const link = inner.querySelector("a[href^='https://example.test/report']");
  link.click(); await sleep(400);
  return { table: !!inner.querySelector("table"), bold: !!inner.querySelector("b"), script: !!inner.querySelector("script"), iframe: !!inner.querySelector("iframe"),
           onclick: !!inner.querySelector("[onclick]"), jsLink: [...inner.querySelectorAll("a")].some(a => /javascript/i.test(a.getAttribute("href") || "")),
           imgs, pwned: win.wrappedJSObject.pwned ?? null,
           cellBg: win.getComputedStyle(inner.querySelector("td")).backgroundColor, uiColor: win.getComputedStyle(root.querySelector(".count")).color,
           paneUrl: msgBrowser().currentURI.scheme };""")
check("rich HTML: table, bold and link kept", c and len(c["rows"]) == 2 and c["rows"][0]["html"] and info["table"] and info["bold"], (c and len(c["rows"]), info))
check("rich HTML: script, iframe, onclick and javascript: link removed", not (info["script"] or info["iframe"] or info["onclick"] or info["jsLink"]) and info["pwned"] is None, info)
check("rich HTML: picture from the mail shown, attachment chip not duplicated", info["imgs"][0].startswith("data:image/png;base64") and c["rows"][0]["atts"] == [], (info["imgs"], c and c["rows"][0]["atts"]))
check("rich HTML: the mail's CSS stays inside its bubble", info["cellBg"] == "rgb(255, 238, 204)" and info["uiColor"] != "rgb(255, 0, 0)" and c["rows"][0]["paper"], info)
check("link opens in the browser, the message pane stays", tb.bg("return window.__opened;") == ["https://example.test/report?q=3"] and info["paneUrl"] == "mailbox", (tb.bg("return window.__opened;"), info["paneUrl"]))

# remote content: a bubble must not fetch anything, even when Thunderbird itself is set to show remote content
tb.js('Services.prefs.setBoolPref("mailnews.message_display.disable_remote_image", false);')
tb.open_folder(SENT)
del remote_hits[:]
tb.select("r2@example.test"); c = tb.chat(); time.sleep(3)   # my plain reply is the displayed message, the tracker mail is a bubble
rinfo = tb.js("""
  const inner = chatRoot().querySelector(".row .html").openOrClosedShadowRoot, win = msgBrowser().contentWindow;
  const all = [...inner.querySelectorAll("*")];
  return { text: inner.querySelector(".m").innerText.replace(/\\s+/g, " ").trim().slice(0, 60),
           leftovers: all.filter(e => /127\\.0\\.0\\.1/.test(e.outerHTML.replace(e.innerHTML, "")) || /127\\.0\\.0\\.1/.test(e.tagName == "STYLE" ? e.textContent : "")).map(e => e.tagName),
           ruleColor: win.getComputedStyle(inner.querySelector("#kept")).color, inlineColor: win.getComputedStyle(inner.querySelector("#styled")).color };""")
check("remote content: the tracker mail is shown as a bubble", c and len(c["rows"]) == 2 and c["rows"][0]["html"] and rinfo["text"].startswith("Письмо с трекерами"), (c and len(c["rows"]), rinfo))
check("remote content: no request leaves, although Thunderbird is set to show remote content", remote_hits == [], sorted(set(remote_hits)))
check("remote content: no remote address is left anywhere in the bubble", rinfo["leftovers"] == [], rinfo["leftovers"])
check("remote content: harmless styling of the mail survives", rinfo["ruleColor"] == "rgb(18, 52, 86)" and rinfo["inlineColor"] == "rgb(101, 67, 33)", rinfo)
raw = tb.bg("""
  const { prepareHtml } = await import("/lib/html.js");
  const data = "data:image/png;base64,iVBORw0KGgo=";
  const r = prepareHtml('<style>.k{background:url(' + data + ');color:red} .x{background:url(http://127.0.0.1:11180/unit.png)}</style>' +
    '<p class="k" style="background-image:url(' + data + ');margin:1px">t <img src="' + data + '"><img src="cid:a@b"><img src="https://127.0.0.1:11180/unit2.png"></p>');
  return { css: r.css, html: r.html };""")
check("remote content: embedded pictures (data:, cid:) are kept, in markup and in CSS",
      raw["css"].count("data:image/png") == 1 and "color: red" in raw["css"] and "11180" not in raw["css"] + raw["html"]
      and raw["html"].count("data:image/png") == 2 and 'src="cid:a@b"' in raw["html"] and "margin: 1px" in raw["html"], raw)
del remote_hits[:]
tb.js('await fetch("http://127.0.0.1:11180/self-check").catch(() => 0); await sleep(300);')
check("remote content: (the recording server is reachable, so silence above means something)", "/self-check" in remote_hits, remote_hits)
tb.js('Services.prefs.clearUserPref("mailnews.message_display.disable_remote_image");')
tb.open_folder(INBOX)
r = tb.js("""
  pane.gViewWrapper.showUnthreaded = true; await sleep(300);
  const ix = id => pane.gDBView.findIndexOfMsgHdr(pane.gFolder.msgDatabase.getMsgHdrForMessageID(id), false);
  pane.threadTree.selectedIndices = [ix("n1@shop.example"), ix("x1@other.example")]; await sleep(1200);
  return pane.gDBView.numSelected;""")
check("multi-selection of unrelated messages left alone", r == 2, r)
# With Thunderbird's "act on the whole collapsed thread" preference off, a collapsed thread stays collapsed
tb.open_folder(INBOX, threaded=True)
r = tb.js("""
  Services.prefs.setBoolPref("mail.operate_on_msgs_in_collapsed_threads", false);
  pane.threadTree.selectedIndex = -1; await sleep(200);
  pane.gDBView.doCommand(Ci.nsMsgViewCommandType.collapseAll); await sleep(400);
  const rows = pane.gDBView.rowCount;
  const ix = id => pane.gDBView.findIndexOfMsgHdr(pane.gFolder.msgDatabase.getMsgHdrForMessageID(id), false);
  pane.threadTree.selectedIndex = ix("e0@agents.example"); await sleep(1500);
  const out = { rows, after: pane.gDBView.rowCount, chat1: chatRoot()?.querySelectorAll(".row").length || 0 };
  pane.threadTree.selectedIndex = ix("c1@example.test"); await sleep(1500);
  out.after2 = pane.gDBView.rowCount; out.chat2 = chatRoot()?.querySelectorAll(".row").length || 0;
  Services.prefs.clearUserPref("mail.operate_on_msgs_in_collapsed_threads");
  return out;""")
c = tb.chat()
check("preference off: threads stay collapsed, each click shows its chat", r["after"] == r["rows"] == r["after2"] and r["chat1"] >= 120 and r["chat2"] == 3, r)
tb.open_folder(INBOX)
# A mail listed before its content is there (the copy in Sent of a mail sent a moment ago, seen with Gmail):
# Thunderbird hands out no text, no attachments and no headers for it, and no error either.
tb.select("a4@example.test"); c = tb.chat(); n = len(c["rows"])
tb.bg("""
  const m = browser.messages;
  window.testBlank = { all: true, ids: [], parts: m.listInlineTextParts, atts: m.listAttachments, heads: m.getHeaders };
  const blank = id => testBlank.all || testBlank.ids.includes(id);
  m.listInlineTextParts = id => (blank(id) ? Promise.resolve([]) : testBlank.parts.call(m, id));
  m.listAttachments = id => (blank(id) ? Promise.resolve([]) : testBlank.atts.call(m, id));
  m.getHeaders = id => (blank(id) ? Promise.resolve({}) : testBlank.heads.call(m, id));
""")
typed = "Письмо, которое почта отдаст не сразу."
tb.js('Services.prefs.setIntPref("mail.default_send_format", 3);')
raw = quick_reply(typed)
tb.js('Services.prefs.clearUserPref("mail.default_send_format");')
mid = _re.search(r"Message-ID: <([^>]+)>", raw, _re.I).group(1)
answers = _re.search(r"In-Reply-To: <([^>]+)>", raw, _re.I).group(1)
for i in range(80):
    c = tb.chat(wait=False)
    if c and len(c["rows"]) == n + 1 and "local" not in c["rows"][-1]["cls"]: break
    time.sleep(0.1)
time.sleep(0.7); c = tb.chat(wait=False)
check("unreadable copy in Sent: the bubble keeps the text as it was typed",
      c and len(c["rows"]) == n + 1 and "local" not in c["rows"][-1]["cls"] and c["rows"][-1]["text"] == typed and not c["rows"][-1]["html"], c and c["rows"][-1])
saved = tb.bg("return (await tbChat.diskGet(%s)) || null;" % json.dumps(mid))
check("unreadable copy: nothing is saved for it", saved is None, saved)
# the same mail arrives in the Inbox as well (a copy to oneself)
shutil.copy(sorted(glob.glob(W + "/out/*.eml"))[-1], W + "/spool/own-copy.eml")
tb.js("""const server = MailServices.accounts.getAccount("account1").incomingServer;
  server.getNewMessages(server.rootFolder.getFolderWithFlags(Ci.nsMsgFolderFlags.Inbox), top.msgWindow, null);""")
for i in range(100):
    e = tb.bg("""const e = [...tbChat.sessions].flatMap(s => s.thread || []).find(e => e.msg.headerMessageId == %s);
      return e ? { shown: e.msg.id, copies: e.copies.map(c => c.id) } : null;""" % json.dumps(mid))
    if e and len(e["copies"]) == 2: break
    time.sleep(0.1)
c = tb.chat(wait=False)
check("unreadable copy: a second copy that cannot be read either changes nothing", e and len(e["copies"]) == 2 and c and len(c["rows"]) == n + 1 and c["rows"][-1]["text"] == typed and not c["rows"][-1]["html"], (e, c and c["rows"][-1]))
tb.bg("testBlank.ids = [%d]; testBlank.all = false;" % e["shown"])
t0 = time.time()
for i in range(300):
    c = tb.chat(wait=False)
    if c and c["rows"][-1]["html"]: break
    time.sleep(0.1)
check("unreadable copy: the mail is looked at again and read from its other copy (%.1fs)" % (time.time() - t0), c and c["rows"][-1]["html"] and c["rows"][-1]["text"] == typed and len(c["rows"]) == n + 1, c and c["rows"][-1])
saved = tb.bg("return (await tbChat.diskGet(%s)) || null;" % json.dumps(mid))
check("unreadable copy: what was read is saved, with the message it answers", saved and "html" in saved and saved["parent"] == answers, saved)
# an old mail with nothing in it is simply empty, and what 0.5.0 saved for a mail read too early is not believed
old = tb.bg("const e = [...tbChat.sessions].flatMap(s => s.thread || []).find(e => e.msg.headerMessageId == 'a4@example.test'); return e.msg.id;")
was = next(r["text"] for r in c["rows"] if "current" in r["cls"])
tb.bg("""testBlank.ids = [%d]; tbChat.diskPut("a4@example.test", { text: "", atts: [], parent: "" }); await new Promise(r => setTimeout(r, 400)); tbChat.bodyCache.clear();""" % old)
tb.select("n1@shop.example"); time.sleep(1); tb.select("a4@example.test"); c = tb.chat(); time.sleep(0.5); c = tb.chat()
waiting = tb.bg("return [...tbChat.sessions].some(s => [...s.blank.values()].some(w => w.timer));")
now = c and next(r["text"] for r in c["rows"] if "current" in r["cls"])
check("empty old mail: shown as empty, not looked at again", was and now == "(no text)" and not waiting, (was, now, waiting))
tb.bg("""const m = browser.messages; m.listInlineTextParts = testBlank.parts; m.listAttachments = testBlank.atts; m.getHeaders = testBlank.heads; tbChat.bodyCache.clear();""")
tb.select("n1@shop.example"); time.sleep(1); tb.select("a4@example.test"); c = tb.chat(); time.sleep(0.5); c = tb.chat()
now = c and next(r["text"] for r in c["rows"] if "current" in r["cls"])
check("empty record saved for a mail that has text: read anew", was and now == was, (was, now))
d = tb.bg("return { opens: tbChat.diag.opens, scans: tbChat.diag.scans, bodies: tbChat.diag.bodies, big: tbChat.diag.bigSkipped, events: tbChat.diag.events.length };")
check("diagnostics are being recorded", d["opens"] > 5 and d["scans"] > 5 and d["bodies"] > 5 and d["big"] >= 1, d)
print("\nALL PASSED" if ok else "\nSOME FAILED")
