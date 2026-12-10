#!/usr/bin/env python3
"""design/tokens-v6.json is the source. This derives:
  design/tokens-v6.css          the same names as CSS variables (--v6-*), with units, for the Mac app
  mock_css()                    the same variables scoped to the mock's frames
  contrast()                    measured WCAG ratios, asserted against v6.contrast floors
Run: python3 tokens.py            writes the CSS and prints the contrast table (markdown)."""
import json, pathlib, re, sys
root = pathlib.Path(__file__).resolve().parents[2]
SRC = root / "tokens-v6.json"
T = json.loads(SRC.read_text())["v6"]

def leaves(node, path=()):
    if isinstance(node, dict) and "$value" in node:
        yield path, node["$value"]
    elif isinstance(node, dict):
        for k, v in node.items():
            if not k.startswith("$"):
                yield from leaves(v, path + (k,))

def kebab(s): return re.sub(r"([a-z0-9])([A-Z])", r"\1-\2", s).lower()

UNITLESS = ("weight",)
def css_value(path, v):
    if isinstance(v, list): return ", ".join('"%s"' % x if " " in x else x for x in v)
    if isinstance(v, str): return v
    top = path[0]
    num = ("%g" % v)
    if path[-1] in UNITLESS or top in ("z", "contrast") or path[:2] == ("font", "weight"): return num
    if top == "motion":
        return num + "ms" if path[1] == "duration" or path[1:] == ("reduce", "duration") else (num + "px" if path[1] == "distance" else num)
    if top == "glass": return num + "px" if path[-1] == "blur" else num
    return num + "px"

def block(theme=None):
    out = []
    for path, v in leaves(T):
        if path[0] == "color":
            if path[1] != theme: continue
            name = ("color",) + path[2:]
        else:
            if theme not in (None, "dark"): continue
            name = path
        out.append("  --v6-%s: %s;" % ("-".join(kebab(p) for p in name), css_value(path, v)))
    return "\n".join(out)

def app_css():
    light = block("light")
    return f"""/* Parley design tokens v6 "Command". Generated from design/tokens-v6.json by design/directions/v6/tokens.py; do not edit.
 Dark is the default. Light applies with data-theme="day" or the system setting.
   This file replaces tokens-v4.css, tokens-v5.css and tokens-v5.1.css in the Mac app's stylesheet entry. */

:root {{
{block("dark")}
}}

:root[data-theme="day"] {{
{light}
}}

@media (prefers-color-scheme: light) {{
  :root:not([data-theme="night"]) {{
{light.replace(chr(10), chr(10) + "  ")[0:0]}{chr(10).join("  " + l for l in light.splitlines())}
  }}
}}
"""

def mock_css(sel=".frame"):
    return f"{sel}{{\n{block('dark')}\n}}\n{sel}[data-theme=\"light\"]{{\n{block('light')}\n}}\n"

def mock_type_css():
    """Per-platform type shorthands for the mock: --t-<role> is a font shorthand, --k-<role> its tracking."""
    out = []
    for plat, sel in (("iphone", ".phone"), ("mac", ".mac")):
        rows = []
        for role, v in T["type"].items():
            r = {k: x["$value"] for k, x in v[plat].items()}
            rows.append("  --t-%s: %d %gpx/%gpx var(--%s);--k-%s: %gpx;" % (kebab(role), r["weight"], r["size"], r["line"], "mono" if r["family"] == "mono" else "font", kebab(role), r["tracking"]))
        out.append("%s{\n%s\n}" % (sel, "\n".join(rows)))
    return "\n".join(out) + "\n"

# ---- contrast ----
def rgb(h):
    h = h.lstrip("#"); return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
def parse(c, under=None):
    """Hex or rgba() -> opaque rgb, compositing over `under` when translucent."""
    if c.startswith("#"): return rgb(c)
    r, g, b, a = [float(x) for x in re.findall(r"[\d.]+", c)]
    u = under or (0, 0, 0)
    return tuple(round(x * a + y * (1 - a)) for x, y in zip((r, g, b), u))
def lum(c):
    f = lambda x: x / 12.92 if x <= 0.03928 else ((x + 0.055) / 1.055) ** 2.4
    r, g, b = (f(x / 255) for x in c); return 0.2126 * r + 0.7152 * g + 0.0722 * b
def ratio(a, b):
    la, lb = lum(a), lum(b); return (max(la, lb) + 0.05) / (min(la, lb) + 0.05)

def contrast():
    floors = {k: v["$value"] for k, v in T["contrast"].items() if isinstance(v, dict)}
    rows, fails = [], []
    for theme in ("dark", "light"):
        C = T["color"][theme]; val = lambda *p: __import__("functools").reduce(lambda n, k: n[k], p, C)["$value"]
        ground = parse(val("ground"))
        surf = {"ground": ground, "surface 1": parse(val("surface", "1")), "surface 2": parse(val("surface", "2")),
                "surface 3": parse(val("surface", "3")), "overlay": parse(val("surface", "overlay"))}
        # worst case under glass: the bar tint over the brightest (dark) or darkest (light) thing that can scroll beneath it
        worst = parse(val("ink", "1"))
        surf["bar, worst case"] = parse(val("chrome", "bar"), worst)
        surf["bar, over ground"] = parse(val("chrome", "bar"), ground)
        def check(label, colour, on, floor):
            for s in on:
                r = ratio(parse(colour), surf[s]); ok = r >= floor
                rows.append((theme, label, colour, s, r, floor, ok))
                if not ok: fails.append((theme, label, s, round(r, 2), floor))
        allsurf = ["ground", "surface 1", "surface 2", "surface 3", "overlay"]
        check("ink 1", val("ink", "1"), allsurf + ["bar, worst case"], floors["body"])
        check("ink body", val("ink", "body"), ["ground", "surface 1", "surface 2", "overlay"], floors["body"])
        check("ink 2", val("ink", "2"), allsurf + ["bar, worst case"], floors["text"])
        check("ink 3", val("ink", "3"), ["ground", "surface 1", "surface 2"], floors["text"])  # ink 3 is banned on glass: it falls under 4.5 in the worst case
        check("on primary", val("ink", "onPrimary"), [], 0)
        r = ratio(parse(val("ink", "onPrimary")), parse(val("primary", "fill")))
        rows.append((theme, "ink on primary", val("ink", "onPrimary"), "primary fill", r, floors["body"], r >= floors["body"]))
        for k in ("danger", "warning", "success"):
            check("status " + k, val("status", k), ["ground", "surface 1", "surface 2", "overlay"], floors["text"])
        for k in C["agent"]:
            check("agent " + k, val("agent", k), ["ground", "surface 1", "surface 2", "surface 3", "overlay", "bar, worst case"], floors["graphic"])
        for s in ("ground", "surface 1"):
            edge = parse(val("line", "strong"), surf[s]); r = ratio(edge, surf[s])
            rows.append((theme, "line strong (field edge)", val("line", "strong"), s, r, 0, True))
        r = ratio(parse(val("ink", "3")), surf["bar, worst case"])
        rows.append((theme, "ink 3 on glass (banned)", val("ink", "3"), "bar, worst case", r, 0, True))
        r = ratio(parse(val("ink", "4")), ground)
        rows.append((theme, "ink 4 (disabled, exempt)", val("ink", "4"), "ground", r, 0, True))
    return rows, fails

def contrast_md(rows):
    out = ["| Theme | Colour | Value | On | Ratio | Floor |", "|---|---|---|---|---|---|"]
    for theme, label, colour, s, r, floor, ok in rows:
        out.append("| %s | %s | `%s` | %s | %.2f | %s |" % (theme, label, colour, s, r, ("%g" % floor) if floor else "none"))
    return "\n".join(out)

if __name__ == "__main__":
    (root / "tokens-v6.css").write_text(app_css())
    rows, fails = contrast()
    print(contrast_md(rows))
    if fails:
        print("\nFAILS:", *fails, sep="\n", file=sys.stderr); sys.exit(1)
    print("\nall floors met; wrote design/tokens-v6.css", file=sys.stderr)
