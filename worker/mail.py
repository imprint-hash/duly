"""Duly's email desk: reads dulypaid@ inbox, asks the Duly API, replies to the sender.

Security:
- Credentials come from env (DULY_MAIL_USER / DULY_MAIL_PASS) or ~/.secrets/duly-mail.txt. Never logged.
- Email content is untrusted data: it is only sent to the Duly API as text. Links are never opened,
  attachments are never opened or saved.
- Replies go only to the From address of the email (never to addresses inside the email).
- Automated mail, our own mail and bounces are ignored. Each sender gets at most DAILY_LIMIT replies a day.
- No email text is stored. pending.json keeps only: reference, wallet, amount, currency, sender, vendor.
Run: python3 -I worker/mail.py          (loop)   |   python3 -I worker/mail.py --once
"""
import base64, email, email.policy, html, imaplib, json, os, re, smtplib, sys, time, urllib.request
from email.message import EmailMessage
from email.utils import parseaddr, make_msgid

API = os.environ.get("DULY_API", "http://localhost:3400").rstrip("/")
WEB = os.environ.get("DULY_WEB", API).rstrip("/")
DAILY_LIMIT = int(os.environ.get("DULY_DAILY_LIMIT", "20"))
STATE = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "data", "pending.json")


def creds():
    u, p = os.environ.get("DULY_MAIL_USER"), os.environ.get("DULY_MAIL_PASS")
    if u and p:
        return u.strip(), p.replace(" ", "").strip()
    with open(os.path.expanduser("~/.secrets/duly-mail.txt")) as f:
        u, p = f.read().split()[:2]
    return u, p


def load_state():
    try:
        with open(STATE) as f:
            return json.load(f)
    except Exception:
        return {"pending": [], "counts": {}}


def save_state(s):
    os.makedirs(os.path.dirname(STATE), exist_ok=True)
    with open(STATE, "w") as f:
        json.dump(s, f)


def post(path, body):
    req = urllib.request.Request(API + path, data=json.dumps(body).encode(), headers={"content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=90) as r:
        return json.load(r)


def get(path):
    with urllib.request.urlopen(API + path, timeout=60) as r:
        return json.load(r)


def text_of(msg):
    """Plain text of the email (and of a forwarded email inside it). HTML is stripped to text."""
    parts = []
    for part in msg.walk():
        ctype = part.get_content_type()
        if part.get_content_disposition() == "attachment":
            continue
        if ctype == "text/plain":
            parts.append(part.get_content())
        elif ctype == "text/html" and not parts:
            raw = part.get_content()
            raw = re.sub(r"(?is)<(script|style).*?</\1>", " ", raw)
            parts.append(html.unescape(re.sub(r"<[^>]+>", " ", raw)))
        elif ctype == "message/rfc822":
            inner = part.get_payload(0)
            parts.append(f"From: {inner.get('From','')}\nDate: {inner.get('Date','')}\nSubject: {inner.get('Subject','')}\n\n" + text_of(inner))
    return re.sub(r"[ \t]+", " ", "\n".join(parts))[:12000]


def money(v, c, d=2):
    try:
        return f"{v:,.{d}f} {c}"
    except Exception:
        return f"{v} {c}"


E = html.escape
WRAP = '<div style="font-family:Arial,Helvetica,sans-serif;max-width:560px;color:#0f1729;line-height:1.5">{}<p style="color:#5b6477;font-size:12px;margin-top:24px">Duly · forward any bill to this address · Rates and checks by CoinGecko · Payments on Solana from your own wallet. Duly never holds money and keeps no email text.</p></div>'


def invoice_html(a, subject):
    inv, p, h = a["inv"], a["payee"], a["health"]
    head = {"ok": "Known wallet", "new": "New wallet", "warn": "WALLET CHANGED. Hold this payment.", "danger": "LOOK-ALIKE WALLET. Don't pay.", "invalid": "No valid wallet", "missing": "No wallet in the invoice"}.get(p["status"], "")
    color = "#0f7a4a" if p["status"] in ("ok", "new") else "#b42318" if p["status"] in ("danger", "invalid", "missing") else "#9a5b00"
    pay_link = WEB + "/#a=" + base64.urlsafe_b64encode(json.dumps({"a": a, "s": subject}, separators=(",", ":")).encode()).decode().rstrip("=")
    action = WEB + "/api/action?d=" + base64.urlsafe_b64encode(json.dumps(a, separators=(",", ":")).encode()).decode().rstrip("=")
    # Phantom's universal link: on a phone this opens the Phantom app itself, which loads the signed invoice and asks you to approve.
    in_phantom = "https://phantom.app/ul/browse/" + urllib.parse.quote(WEB + "/?pay=1" + pay_link[len(WEB) + 1:], safe="") + "?ref=" + urllib.parse.quote(WEB, safe="")
    blink = "https://dial.to/?action=" + urllib.parse.quote("solana-action:" + action, safe="") + ("" if a.get("cluster") == "mainnet" else "&cluster=devnet")
    due = f" · due {E(inv['due'])}" if inv.get("due") else ""
    smart = WEB + "/?pay=1" + pay_link[len(WEB) + 1:]  # one link: computer uses the Phantom extension, phone hops into the Phantom app
    btn = (f'<p><a href="{E(smart)}" style="background:linear-gradient(100deg,#9945ff,#14f195);color:#07090d;padding:13px 22px;border-radius:10px;text-decoration:none;font-weight:bold">'
           f'{"Review and pay" if p["status"] == "warn" else "Pay"} {a["usdc"]:,.2f} USDC in your wallet</a></p>'
           f'<p style="font-size:13px;color:#5b6477">Opens Phantom with the payment ready: you approve it with one tap. '
           f'Or <a href="{E(in_phantom)}">open in the Phantom app</a>, or pay <a href="{E(blink)}">as a Solana Blink</a>.</p>') if a.get("pay") else \
          f'<p style="color:#b42318"><b>Duly held this payment.</b> {E(p["note"])}</p>'
    body = f"""
<p style="color:#5b6477;margin:0">{E(inv['vendor'])}{' · invoice ' + E(str(inv['number'])) if inv.get('number') else ''}{due}</p>
<p style="font-size:34px;font-weight:bold;margin:4px 0">{a['usdc']:,.2f} USDC</p>
<p style="color:#5b6477;margin:0 0 16px">= {money(inv['amount'], a['rate']['currency'])} at today's rate (1 USDC = {a['rate']['perUsdc']:.4f} {E(a['rate']['currency'])})</p>
<p style="background:#f3f4f7;padding:10px 12px;border-radius:8px;border-left:4px solid {color}"><b style="color:{color}">{E(head)}</b><br>{E(p['note'])}</p>
<p style="background:#f3f4f7;padding:10px 12px;border-radius:8px;border-left:4px solid {'#0f7a4a' if h['ok'] else '#b42318'}"><b>{'USDC is healthy' if h['ok'] else 'USDC is off its dollar'}</b><br>{E(h['note'])}, verified token, {h['holders']/1e6:.1f}M holders (CoinGecko)</p>
{btn}
<p style="color:#5b6477;font-size:13px">When the payment lands on Solana, Duly emails you a receipt with its value at that minute.{' (Demo: Solana ' + E(a['cluster']) + ' test USDC.)' if a.get('cluster') != 'mainnet' else ''}</p>"""
    return WRAP.format(body)


def newsletter_html(a):
    rows = "".join(
        f"<tr><td style='padding:8px 0'><b>{E(r['name'])}</b> ({E(r['stance'])})<br><span style='color:#5b6477;font-size:13px'>{E(r.get('why', {}).get('text', '') if r.get('why') else '')}</span></td>"
        f"<td style='text-align:right;font-weight:bold;color:{'#0f7a4a' if (r.get('change') or 0) >= 0 else '#b42318'}'>{'' if r.get('change') is None else ('+' if r['change'] >= 0 else '') + format(r['change'] * 100, '.1f') + '%'}</td></tr>"
        for r in a["rows"])
    since = a["nl"].get("sentDate") or "the email"
    return WRAP.format(f"<p><b>{E(a['nl'].get('sender',''))}</b> made {len(a['rows'])} calls. How each has done since {E(since)}:</p><table style='width:100%;border-collapse:collapse'>{rows}</table><p style='color:#5b6477;font-size:13px'>Prices then and now, and why they moved: CoinGecko historical data and Coin Insights.</p>")


def send(smtp_user, smtp_pass, to, subject, html_body, in_reply_to=None):
    m = EmailMessage()
    m["From"] = f"Duly <{smtp_user}>"
    m["To"] = to
    m["Subject"] = subject if subject.lower().startswith("re:") else "Re: " + subject
    m["Message-ID"] = make_msgid(domain="duly")
    m["Auto-Submitted"] = "auto-replied"
    if in_reply_to:
        m["In-Reply-To"] = in_reply_to
        m["References"] = in_reply_to
    m.set_content("Open this email in an HTML-capable mail app to see Duly's answer.")
    m.add_alternative(html_body, subtype="html")
    with smtplib.SMTP_SSL("smtp.gmail.com", 465) as s:
        s.login(smtp_user, smtp_pass)
        s.send_message(m)


def handle_inbox(user, pw, state, box="INBOX"):
    # New senders' bills often land in Spam (e.g. no subject). There Duly only answers real invoices.
    from_spam = box != "INBOX"
    M = imaplib.IMAP4_SSL("imap.gmail.com")
    M.login(user, pw)
    M.select(box)
    _, data = M.search(None, "UNSEEN")
    today = time.strftime("%Y-%m-%d")
    if state.get("day") != today:
        state["day"], state["counts"] = today, {}
    for num in data[0].split()[:20]:
        _, raw = M.fetch(num, "(RFC822)")
        M.store(num, "+FLAGS", "\\Seen")
        msg = email.message_from_bytes(raw[0][1], policy=email.policy.default)
        sender = parseaddr(msg.get("From", ""))[1].lower()
        subject = (str(msg.get("Subject") or "").strip() or "your invoice")[:150]
        if not sender or sender == user.lower() or re.search(r"(no-?reply|mailer-daemon|postmaster)", sender) \
                or msg.get("Auto-Submitted", "no").lower() != "no" or msg.get("List-Id") or msg.get("Precedence", "").lower() in ("bulk", "junk", "list"):
            continue
        n = state["counts"].get(sender, 0)
        if n >= DAILY_LIMIT:
            continue
        state["counts"][sender] = n + 1
        try:
            r = post("/api/read", {"text": f"Subject: {subject}\n\n" + text_of(msg), "home": os.environ.get("DULY_HOME", "USD")})
            a = r["answer"]
            if from_spam and a["kind"] != "invoice":
                continue
            if a["kind"] == "invoice":
                send(user, pw, sender, subject, invoice_html(a, subject), msg.get("Message-ID"))
                if a.get("pay"):
                    state["pending"].append({"to": sender, "subject": subject, "reference": a["reference"], "wallet": a["inv"]["wallet"],
                                             "usdc": a["usdc"], "currency": a["rate"]["currency"], "vendor": a["inv"]["vendor"],
                                             "number": a["inv"].get("number"), "cluster": a.get("cluster"), "at": time.time()})
            elif a["kind"] == "newsletter":
                send(user, pw, sender, subject, newsletter_html(a), msg.get("Message-ID"))
            else:
                send(user, pw, sender, subject, WRAP.format("<p>Duly reads bills and invoices (and newsletters that recommend coins). This email didn't look like either. Forward the invoice itself, or paste its text into the body.</p>"), msg.get("Message-ID"))
            print("replied:", a["kind"], "to", sender.split("@")[-1])
        except Exception as e:
            print("failed on one email:", str(e)[:160])
    M.logout()


def handle_receipts(user, pw, state):
    keep = []
    for p in state["pending"]:
        if time.time() - p["at"] > 14 * 86400:
            continue
        try:
            q = urllib.parse.urlencode({"reference": p["reference"], "wallet": p["wallet"], "usdc": p["usdc"], "currency": p["currency"], "home": os.environ.get("DULY_HOME", "USD")})
            r = get("/api/check?" + q)
        except Exception:
            keep.append(p); continue
        if not r.get("paid"):
            keep.append(p); continue
        vals = " · ".join(money(r["received"] * v, c) for c, v in r["values"].items() if v)
        link = f"https://explorer.solana.com/tx/{r['signature']}" + ("" if r.get("cluster") == "mainnet" else f"?cluster={r.get('cluster')}")
        body = WRAP.format(f"""<p style="font-size:22px;font-weight:bold;color:#0f7a4a;margin:0">PAID</p>
<p><b>{E(p['vendor'])}{' · invoice ' + E(str(p['number'])) if p.get('number') else ''}</b><br>{r['received']:,.2f} USDC · {time.strftime('%d %b %Y %H:%M UTC', time.gmtime(r['at']/1000))}<br>
Worth {E(vals)} at that minute (CoinGecko)<br>{'Paid in full.' if r['full'] else 'Short by ' + format(p['usdc'] - r['received'], ',.2f') + ' USDC.'}</p>
<p><a href="{E(link)}">Proof on Solana</a></p>""")
        try:
            send(user, pw, p["to"], "Receipt: " + p["subject"], body)
            print("receipt sent")
        except Exception as e:
            keep.append(p); print("receipt failed:", str(e)[:120])
    state["pending"] = keep


import urllib.parse  # noqa: E402

if __name__ == "__main__":
    user, pw = creds()
    once = "--once" in sys.argv
    while True:
        st = load_state()
        try:
            handle_inbox(user, pw, st); handle_inbox(user, pw, st, "[Gmail]/Spam")
            handle_receipts(user, pw, st)
        except Exception as e:
            print("cycle error:", str(e)[:160])
        save_state(st)
        if once:
            break
        time.sleep(int(os.environ.get("DULY_POLL_SECONDS", "20")))
