"""Instagram data export (JSON, messages) -> my-replies.json for the extension.

Pairs "what a friend wrote" -> "how I answered", so the bot can show the model
how I replied in similar situations. Everything stays on this Mac.

    python3 -I learn/build_pairs.py ~/Downloads/your_instagram_activity "Your Name" [YYYY-MM-DD]

"Your Name" is your display name exactly as it appears in the export (sender_name).
The optional date is when you turned the bot on: replies from that day on may be the
bot's, not yours, so they are left out (default: today).
"""
import datetime
import glob
import json
import os
import re
import sys

BOT_START = datetime.datetime.now().timestamp() * 1000  # later replies may be the bot's, not mine (3rd argument)
MAX_GAP_MS = 6 * 3600 * 1000  # a reply hours later is a new conversation, not an answer
# the bot answers anyone, so my swearing with close friends stays out of the examples
SWEAR = re.compile(r"ху[йяїєю]|пизд|(?<![а-яіїєґ])(бля|[єеї]б[ауаи]|сук[аи]\b|муда|п[іи]дар)", re.I)
SYSTEM = re.compile(r"sent an attachment\.?$|^Reacted .* to |^Liked a message$|unsent a message|started a (video )?call|^.{0,40} call ended|joined the call|^Message request accepted\.?$", re.I)


def fix(s):
    """Instagram writes UTF-8 bytes as latin-1 characters ("Ð\x9fÑ\x80Ð¸" for "При")."""
    try:
        return s.encode("latin-1").decode("utf-8")
    except (UnicodeEncodeError, UnicodeDecodeError):
        return s


def describe(m):
    """Message text the same way content.js shows it to the model."""
    text = fix(m.get("content", ""))
    if SYSTEM.search(text):
        text = ""
    text = re.sub(r"^Message request accepted\.?\s*", "", text)
    share = m.get("share")
    if share:
        owner = fix(share.get("original_content_owner", ""))
        caption = fix(share.get("share_text", "")).replace("\n", " ")[:150]
        link = share.get("link", "")
        if "instagram.com" in link or not link:
            kind = "рілс" if "/reel" in link else "пост"
            text = (text + " [" + kind + (" від " + owner if owner else "") + (": " + caption if caption else "") + "]").strip()
        else:
            text = (text + " [посилання: " + (caption or link) + "]").strip()
    if m.get("photos"):
        text = (text + " [фото]").strip()
    if m.get("videos"):
        text = (text + " [відео]").strip()
    if m.get("audio_files"):
        text = (text + " [голосове]").strip()
    return text


def turns(messages, me):
    """Consecutive bubbles from one side become one turn: (mine, text, plain_text_only, first_ts, last_ts)."""
    out = []
    for m in sorted(messages, key=lambda m: m["timestamp_ms"]):
        text = describe(m)
        if not text:
            continue
        mine = fix(m["sender_name"]) == me
        plain = "share" not in m and not any(m.get(k) for k in ("photos", "videos", "audio_files"))
        ts = m["timestamp_ms"]
        if out and out[-1][0] == mine and ts - out[-1][4] < MAX_GAP_MS:
            prev = out[-1]
            out[-1] = (mine, prev[1] + "\n" + text, prev[2] and plain, prev[3], ts)
        else:
            out.append((mine, text, plain, ts, ts))
    return out


def main(export_dir, me):
    pairs, mine_total = [], 0
    for f in sorted(glob.glob(os.path.join(export_dir, "messages", "inbox", "*", "message_*.json"))):
        d = json.load(open(f, encoding="utf-8"))
        chat = fix(d.get("title", ""))
        if len(d.get("participants", [])) > 2:
            continue  # group chats: my replies there are aimed at many people
        ts_list = turns(d["messages"], me)
        for prev, cur in zip(ts_list, ts_list[1:]):
            if not cur[0] or prev[0] or not cur[2]:
                continue  # need: their turn, then my plain-text turn
            mine_total += 1
            if cur[3] >= BOT_START or cur[3] - prev[4] > MAX_GAP_MS:
                continue
            reply = cur[1].replace("\n", " / ")
            if len(reply) > 280 or SWEAR.search(reply) or re.fullmatch(r"\s*https?://\S+\s*", reply):
                continue
            pairs.append({"c": chat, "t": prev[1].replace("\n", " / ")[-300:], "m": reply, "ts": cur[3]})
    pairs.sort(key=lambda p: p["ts"])
    out = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "my-replies.json")
    json.dump(pairs, open(out, "w", encoding="utf-8"), ensure_ascii=False)
    print(f"{len(pairs)} pairs from {len({p['c'] for p in pairs})} chats -> {out}")


if __name__ == "__main__":
    if len(sys.argv) < 3:
        sys.exit(__doc__)
    if len(sys.argv) > 3:
        BOT_START = datetime.datetime.strptime(sys.argv[3], "%Y-%m-%d").timestamp() * 1000
    main(os.path.expanduser(sys.argv[1]), sys.argv[2])
