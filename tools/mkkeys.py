#!/usr/bin/env python3
"""Key the interface copy by id (copy.js): proposes keys, and applies a corrected list one area at a time.

  python3 tools/mkkeys.py propose > keys.tsv   every unkeyed string with a proposed key, for a human to correct
  python3 tools/mkkeys.py apply AREA keys.tsv  key that area: data-tz in index.html, t() in app.js, records in copy.js
  python3 tools/mkkeys.py add FILE             records written by hand (KEY, English, Danish; tab-separated)
  python3 tools/mkkeys.py left                 what is still outside the key set, with a count per reason

keys.tsv columns: key, area, where (html:<line> or js:<line>), English, Danish. Edit key and area freely; the rows
are matched back by their English and Danish. A row whose key is "-" is left out (give the reason in the area
column). Nothing is applied that is not in the file, so no proposed key is ever kept without being read first.

Strings: index.html's text and its aria-label, title, placeholder and alt attributes (Danish from DA_TEXT, or the
English where there is none), and app.js's tx("…", "…") pairs of string literals. A pair whose template holds one
runtime value becomes t(key, { name: value }); constants in capitals (PRACTISE_REPS) count as no runtime value.
Pairs built from two or more runtime values, or whose two languages are built differently (plurals, the Danish
genitive), and pairs that are data (tx(b.en, b.da)) are listed by `left` and stay on tx().
"""
import json
import re
import subprocess
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
AREAS = ["common", "app", "welcome", "home", "play", "results", "settings", "account", "board", "howto", "privacy"]
PARTS = ["text", "aria", "title", "ph", "alt", "label", "hint", "error", "note"]
KEY = re.compile(r"^tz\.(%s)(\.[a-z0-9]+){1,4}\.(%s)$" % ("|".join(AREAS), "|".join(PARTS)))
ATTRS = {"aria-label": "aria", "title": "title", "placeholder": "ph", "alt": "alt"}
VOID = {"area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"}
WORDY = re.compile(r"[A-Za-zÀ-ÿ一-鿿]")


def valid_key(k):
    return bool(KEY.match(k)) and len(k) <= 64 and 3 <= k.count(".") + 1 <= 6


# ---------- index.html ----------
class Page(HTMLParser):
    def __init__(self, text):
        super().__init__(convert_charrefs=True)
        self.stack, self.els, self.skip = [], [], 0
        self.offs = [0]
        for line in text.split("\n"):
            self.offs.append(self.offs[-1] + len(line) + 1)

    def off(self):
        line, col = self.getpos()
        return self.offs[line - 1] + col

    def _el(self, tag, attrs):
        el = {"tag": tag, "attrs": dict(attrs), "start": self.off(), "raw": self.get_starttag_text(), "texts": [],
              "parent": self.stack[-1] if self.stack else None, "line": self.getpos()[0]}
        self.els.append(el)
        return el

    def handle_starttag(self, tag, attrs):
        el = self._el(tag, attrs)
        if tag in ("script", "style", "svg", "title", "head"):
            self.skip += 1
            el["skipper"] = True
        if tag not in VOID:
            self.stack.append(el)

    def handle_startendtag(self, tag, attrs):
        self._el(tag, attrs)

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, -1, -1):
            if self.stack[i]["tag"] == tag:
                self.skip -= sum(1 for e in self.stack[i:] if e.get("skipper"))
                del self.stack[i:]
                return

    def handle_data(self, d):
        if not self.skip and self.stack and d.strip():
            self.stack[-1]["texts"].append(d.strip())


def page():
    text = (ROOT / "index.html").read_text(encoding="utf-8")
    p = Page(text)
    p.feed(text)
    return text, p.els


def ancestors(el):
    while el:
        yield el
        el = el["parent"]


# The area of a piece of index.html: from the nearest ancestor with one of these ids.
HTML_AREA = {"welcome": "welcome", "home": "home", "play": "play", "results": "results", "sheet": "settings",
             "howto": "howto", "lenSheet": "play", "missedSheet": "welcome", "shareSheet": "board",
             "updSheet": "app", "boardSheet": "board", "gSheet": "account", "ppSheet": "privacy"}
# Parts of the Settings sheet that are about the account (sign-in, sync, deleting the synced data).
ACCOUNT_IDS = {"syncRow", "syncNote", "eraseBtn", "eraseConfirm", "syncSignIn", "googleSwitch", "appleSwitch", "logoutBtn",
               "logoutConfirm", "googleNewRow", "googleAs", "googleNew", "appleNew", "googleErr"}


def html_area(el):
    for a in ancestors(el):
        i = a["attrs"].get("id")
        if i in ACCOUNT_IDS:
            return "account"
        if i in HTML_AREA:
            return HTML_AREA[i]
    return "app"


def not_copy(s):
    """Why a piece of text is not copy, or None: no words (numbers, symbols, emoji)."""
    return None if WORDY.search(s) else "no words (numbers, symbols, emoji)"


def da_text():
    js = (ROOT / "data.js").read_text(encoding="utf-8")
    if "const DA_TEXT" not in js:
        return {}
    out = subprocess.check_output(["node", "-e", 'eval(require("fs").readFileSync(process.argv[1],"utf8").replace(/^const /mg,"var ")); console.log(JSON.stringify(typeof DA_TEXT === "object" ? DA_TEXT : {}))', str(ROOT / "data.js")])
    return json.loads(out)


def html_items():
    """(el, slot, English) for every unkeyed copy string in index.html; and the skipped ones with their reason."""
    _, els = page()
    items, skipped = [], []
    for el in els:
        if el["tag"] in ("html", "head", "meta", "link"):
            continue
        a = el["attrs"]
        if el["texts"] and "data-tz" not in a:
            copy = [s for s in el["texts"] if not not_copy(s)]
            for s in el["texts"]:
                if not_copy(s):
                    skipped.append((not_copy(s), s))
            if a.get("id") == "appVersion":
                skipped.append(("the app version (a runtime value)", el["texts"][0]))
            elif len(copy) > 1:
                sys.exit(f"index.html:{el['line']}: <{el['tag']}> holds {len(copy)} pieces of copy; wrap them in spans first")
            elif copy:
                if el["texts"][0] != copy[0]:
                    sys.exit(f"index.html:{el['line']}: <{el['tag']}>'s copy is not its first text")
                items.append((el, "text", copy[0]))
        for attr, slot in ATTRS.items():
            if a.get(attr) and "data-tz-" + slot not in a:
                if not_copy(a[attr]):
                    skipped.append((not_copy(a[attr]), a[attr]))
                else:
                    items.append((el, slot, a[attr]))
    return items, skipped


# ---------- app.js ----------
def read_lit(s, i):
    """A JS string literal at s[i]: (parts, end), parts [('s', text) | ('e', expression)]."""
    q, i, parts, buf = s[i], i + 1, [], ""
    while True:
        c = s[i]
        if c == "\\":
            n = s[i + 1]
            buf += {"n": "\n", "t": "\t", "\\": "\\", "'": "'", '"': '"', "`": "`"}.get(n, "\\" + n)
            i += 2
        elif c == q:
            parts.append(("s", buf))
            return parts, i + 1
        elif q == "`" and s.startswith("${", i):
            parts.append(("s", buf))
            buf, depth, j = "", 1, i + 2
            while depth:
                if s[j] in "\"'`":
                    j = read_lit(s, j)[1]
                    continue
                depth += {"{": 1, "}": -1}.get(s[j], 0)
                j += 1
            parts.append(("e", s[i + 2:j - 1].strip()))
            i = j
        else:
            buf += c
            i += 1


def ws(s, i):
    while s[i] in " \t\r\n":
        i += 1
    return i


def tx_calls(src):
    """Every tx( call in app.js: dict(start, end, line, en, da) or dict(start, line, why) when it isn't a pair of literals."""
    out = []
    for m in re.finditer(r"(?<![\w.$])tx\(", src):
        line = src.count("\n", 0, m.start()) + 1
        before = src[src.rfind("\n", 0, m.start()) + 1:m.start()]
        if "//" in before:
            continue  # a comment
        i = ws(src, m.end())
        try:
            if src[i] not in "\"'`":
                raise ValueError
            en, j = read_lit(src, i)
            j = ws(src, j)
            if src[j] != ",":
                raise ValueError
            k = ws(src, j + 1)
            if src[k] not in "\"'`":
                raise ValueError
            da, e = read_lit(src, k)
            e = ws(src, e)
            if src[e] != ")":
                raise ValueError
            out.append({"start": m.start(), "end": e + 1, "line": line, "en": en, "da": da})
        except (ValueError, IndexError):
            out.append({"start": m.start(), "line": line, "why": "data, not a pair of literals (tx(b.en, b.da))", "text": src[m.start():m.start() + 70]})
    return out


CONST = re.compile(r"^[A-Z][A-Z0-9_]*$")
NAMES = {"PRACTISE_REPS": "reps", "maskName(profile.name)": "mask", "owner(n)": "owner", "owner(p.name)": "owner",
         'u.email ? ` (${u.email})` : ""': "email", "updPending.version": "version", "live.version": "version", "reps[w]": "done"}


def name_of(expr):
    if expr in NAMES:
        return NAMES[expr]
    ids = [x for x in re.findall(r"[A-Za-z_]\w*", expr) if x not in ("profile", "length", "u", "p", "x", "it", "last", "taken")]
    return re.sub(r"[^a-z0-9]", "", (ids[-1] if ids else "v").lower()) or "v"


def template(parts):
    """('Version {version}', {'version': 'live.version'}) from literal parts."""
    text, vals = "", {}
    for kind, v in parts:
        if kind == "s":
            text += v
        else:
            n = name_of(v)
            if n in vals and vals[n] != v:
                raise ValueError(f"two values named {n}")
            vals[n] = v
            text += "{" + n + "}"
    return text, vals


def classify(c):
    """('key', en, da, values) for a pair that becomes a key, or ('left', reason)."""
    if "why" in c:
        return ("left", c["why"])
    try:
        en, ev = template(c["en"])
        da, dv = template(c["da"])
    except ValueError as e:
        return ("left", str(e))
    if ev != dv:
        return ("left", "the two languages are built differently (plurals, the Danish genitive)")
    runtime = [v for v in ev.values() if not CONST.match(v)]
    if len(runtime) > 1:
        return ("left", "built from two or more runtime values")
    if "<" in en or "<" in da:
        return ("left", "holds markup")
    return ("key", en, da, ev)


JS_AREA = [(547, "settings"), (1200, "play"), (1267, "home"), (1534, "app"), (1878, "settings"), (2070, "results"),
           (2263, "welcome"), (2721, "account"), (2904, "board"), (3245, "app"), (3318, "settings"), (10 ** 9, "privacy")]


def js_area(line):
    for end, area in JS_AREA:
        if line < end:
            return area


# ---------- proposing ----------
def slugify(words, n=3):
    w = [x for x in re.findall(r"[a-z0-9]+", words.lower()) if x not in ("the", "a", "an", "of", "to", "your", "you", "is", "and", "this", "it", "in", "on", "with")]
    return "".join(w[:n])[:24] or "x"


def propose():
    _, _ = page()
    da = da_text()
    rows = {}  # (en, da) -> {areas, wheres, slug, part}
    items, _ = html_items()
    for el, slot, en in items:
        d = da.get(en, en)
        i = el["attrs"].get("id", "")
        role = {"button": "button", "h1": "title", "h2": "title", "h3": "title", "a": "link"}.get(el["tag"], "")
        base = re.sub(r"(Btn|Title|Text|Note|Msg|Label)$", "", i)
        slug = re.sub(r"[^a-z0-9]", "", base.lower()) if i else slugify(en)
        r = rows.setdefault((en, d), {"areas": set(), "where": [], "slug": slug, "role": role, "part": slot})
        r["areas"].add(html_area(el))
        r["where"].append(f"html:{el['line']}")
    src = (ROOT / "app.js").read_text(encoding="utf-8")
    for c in tx_calls(src):
        k = classify(c)
        if k[0] != "key":
            continue
        _, en, d, _ = k
        r = rows.setdefault((en, d), {"areas": set(), "where": [], "slug": slugify(en), "role": "", "part": "text"})
        r["areas"].add(js_area(c["line"]))
        r["where"].append(f"js:{c['line']}")
    taken = set(existing_copy()["en"])
    out = []
    for (en, d), r in sorted(rows.items(), key=lambda x: x[1]["where"][0]):
        area = "common" if len(r["areas"]) > 1 else r["areas"].pop()
        segs = ["tz", area, r["slug"]] + ([r["role"]] if r["role"] else []) + [r["part"]]
        key, n = ".".join(segs), 2
        while key in taken:
            segs[2] = r["slug"] + str(n)
            key, n = ".".join(segs), n + 1
        taken.add(key)
        out.append((key, area, ",".join(r["where"]), en, d))
    for row in out:
        print("\t".join(x.replace("\t", " ").replace("\n", "\\n") for x in row))


# ---------- copy.js ----------
def existing_copy():
    p = ROOT / "copy.js"
    if not p.exists():
        return {"en": {}, "da": {}}
    out = subprocess.check_output(["node", "-e", 'eval(require("fs").readFileSync(process.argv[1],"utf8").replace(/^const /mg,"var ")); console.log(JSON.stringify(COPY))', str(p)])
    return json.loads(out)


def write_copy(c):
    keys = sorted(c["en"])
    if sorted(c["da"]) != keys:
        sys.exit("copy.js: English and Danish must have the same keys")
    lines = ["// The interface copy, by key (tz.<area>.<slug>.<part>), in English and Danish: the only source of these strings.",
             "// index.html keeps its English inline (data-tz, data-tz-aria …) and app.js asks by key with t(); tools/mkkeys.py",
             "// adds keys, and tests/copy.js checks that every key is asked for, has both languages, and matches the page.",
             "const COPY = {"]
    for lang in ("en", "da"):
        lines.append(f"  {lang}: {{")
        lines += [f"    {json.dumps(k)}: {json.dumps(c[lang][k], ensure_ascii=False)}," for k in keys]
        lines.append("  },")
    lines.append("};")
    (ROOT / "copy.js").write_text("\n".join(lines) + "\n", encoding="utf-8")


def js_str(s):
    return json.dumps(s, ensure_ascii=False)


def apply(area, tsv):
    if area not in AREAS:
        sys.exit(f"area must be one of {AREAS}")
    want = {}
    for line in Path(tsv).read_text(encoding="utf-8").splitlines():
        if not line.strip() or line.startswith("#"):
            continue
        key, a, where, en, d = line.split("\t")
        en, d = en.replace("\\n", "\n"), d.replace("\\n", "\n")
        if key == "-" or a != area:
            continue
        if not valid_key(key) or key.split(".")[1] != area:
            sys.exit(f"bad key for {area}: {key}")
        want[(en, d)] = key
    copy = existing_copy()
    for (en, d), key in want.items():
        if key in copy["en"] and (copy["en"][key], copy["da"][key]) != (en, d):
            sys.exit(f"{key} already means {copy['en'][key]!r}")
        copy["en"][key], copy["da"][key] = en, d
    da = da_text()
    # index.html: the key on the element (its own text) or data-tz-<slot> (an attribute)
    text, _ = page()
    items, _ = html_items()
    edits, used_html = [], set()
    for el, slot, en in items:
        key = want.get((en, da.get(en, en)))
        if not key and en not in da:  # page text with no Danish that the code always rewrites: the code's key
            same = [k for (e, _), k in want.items() if e == en]
            key = same[0] if len(same) == 1 else None
            if key:
                print(f"index.html:{el['line']}: no Danish in DA_TEXT; {key} gives it")
        if not key:
            continue
        attr = "data-tz" if slot == "text" else "data-tz-" + slot
        raw = el["raw"]
        close = len(raw) - (2 if raw.endswith("/>") else 1)
        edits.append((el["start"] + close, f' {attr}="{key}"'))
        used_html.add(key)
    for pos, ins in sorted(edits, reverse=True):
        text = text[:pos] + ins + text[pos:]
    (ROOT / "index.html").write_text(text, encoding="utf-8")
    # app.js: tx("…", "…") → t("key") or t("key", { name: value })
    src = (ROOT / "app.js").read_text(encoding="utf-8")
    n_js = 0
    for c in sorted(tx_calls(src), key=lambda c: c["start"], reverse=True):
        k = classify(c)
        if k[0] != "key" or (k[1], k[2]) not in want:
            continue
        key, vals = want[(k[1], k[2])], k[3]
        call = f't("{key}"' + (", { " + ", ".join(f"{n}: {v}" for n, v in vals.items()) + " })" if vals else ")")
        src = src[:c["start"]] + call + src[c["end"]:]
        n_js += 1
    (ROOT / "app.js").write_text(src, encoding="utf-8")
    write_copy(copy)
    # DA_TEXT: drop the entries index.html no longer needs (every node with that English is keyed)
    left_en = {en for _, _, en in html_items()[0]}
    data = (ROOT / "data.js").read_text(encoding="utf-8")
    dropped = 0
    for en in list(da):
        if en not in left_en:
            pat = re.compile(r"\n  " + re.escape(js_str(en)) + r":(?: |\n +)[^\n]*,(?=\n)")  # the Danish on the same line or the next
            data, n = pat.subn("", data)
            if n != 1:
                sys.exit(f"data.js: DA_TEXT entry {en!r} not found once")
            dropped += 1
    if not left_en:
        data, n = re.subn(r"\n// index.html's own text in Danish[^\n]*\n[^\n]*\nconst DA_TEXT = \{\n\};\n", "\n", data)
        if n != 1:
            sys.exit("data.js: the empty DA_TEXT block not found")
    (ROOT / "data.js").write_text(data, encoding="utf-8")
    print(f"{area}: {len(want)} keys; index.html {len(used_html)} keys placed ({len(edits)} places), app.js {n_js} calls, DA_TEXT -{dropped}")


def left():
    items, skipped = html_items()
    reasons = {}
    for why, s in skipped:
        reasons.setdefault("index.html: " + why, []).append(s)
    for el, slot, en in items:
        reasons.setdefault("index.html: not keyed yet", []).append(en)
    src = (ROOT / "app.js").read_text(encoding="utf-8")
    for c in tx_calls(src):
        k = classify(c)
        why = k[1] if k[0] == "left" else "not keyed yet"
        reasons.setdefault("app.js tx(): " + why, []).append(f"{c['line']}")
    for why, xs in sorted(reasons.items()):
        print(f"{len(xs):4d}  {why}")
    return reasons


def add(rows):
    """Records written by hand (a plural's two forms, a table of copy): KEY<TAB>English<TAB>Danish per line."""
    copy = existing_copy()
    for line in rows:
        if not line.strip():
            continue
        key, en, d = line.split("\t")
        if not valid_key(key):
            sys.exit(f"bad key {key}")
        if key in copy["en"] and (copy["en"][key], copy["da"][key]) != (en, d):
            sys.exit(f"{key} already means {copy['en'][key]!r}")
        copy["en"][key], copy["da"][key] = en, d
    write_copy(copy)


if __name__ == "__main__":
    cmd = sys.argv[1] if len(sys.argv) > 1 else ""
    if cmd == "propose":
        propose()
    elif cmd == "apply" and len(sys.argv) == 4:
        apply(sys.argv[2], sys.argv[3])
    elif cmd == "add" and len(sys.argv) == 3:
        add(Path(sys.argv[2]).read_text(encoding="utf-8").splitlines())
    elif cmd == "left":
        left()
    else:
        sys.exit(__doc__)
