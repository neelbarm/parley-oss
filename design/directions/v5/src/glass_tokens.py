#!/usr/bin/env python3
"""Writes design/tokens-v5.1.json and design/tokens-v5.1.css from glass_values.py. Run from this folder: python3 glass_tokens.py
Layer order: tokens-v4, tokens-v5, tokens-v5.1. This file never edits v4 or v5; it checks that it only adds names or
overrides the ones listed in OVERRIDES, and that JSON and CSS agree name for name."""
import json, os, re, sys
from glass_values import V, E, rgba
HERE = os.path.dirname(os.path.abspath(__file__)); DESIGN = os.path.abspath(os.path.join(HERE, '..', '..', '..'))

def c(v, d=None, t='color'):
    o = {'$value': v, '$type': t}
    if d: o['$description'] = d
    return o
def dim(v, d=None): return c(v, d, 'dimension')
def dur(v, d=None): return c(v, d, 'duration')
def num(v, d=None): return c(v, d, 'number')
def sh(v, d=None): return c(v, d, 'shadow')

def theme(th):
    g = V[th]['glass']; e = E[th]
    return {
     'glass': {
       'clear': c(rgba(*g['clear']), 'NEW. Icon-only controls: back, find, plus, the key stack. Never carries words.'),
       **({'regular': c(rgba(*g['regular']), 'CHANGED from rgba(38, 52, 70, 0.55): night glass now dims its backdrop, so the tint is a little denser. Day regular is unchanged from v4.')} if th == 'night' else {}),
       'field': c(rgba(*g['field']), 'NEW. The composer field. Denser than regular because it carries a placeholder and what you type.'),
       'solidClear': c(e['solidClear'], 'NEW. Reduce Transparency twin of clear.'),
       'solidField': c(e['solidField'], 'NEW. Reduce Transparency twin of field.'),
       'sheen': c(e['sheen'], 'NEW. Top stop of the lit gradient over the tint; reaches 0 at 46% of the height.'),
       'rimTop': c(e['rimTop'], 'NEW. 1 px gradient rim, top.'),
       'rimSide': c(e['rimSide'], 'NEW. 1 px gradient rim, at half height.'),
       'rimBottom': c(e['rimBottom'], 'NEW. 1 px gradient rim, bottom lip.'),
       'shade': c(e['shade'], 'NEW. 1 px inner shade on the bottom edge.'),
       **({'edge': c(e['edge'], 'CHANGED from rgba(12, 22, 32, 0.10): the outer hairline has to hold a white capsule on a near-white ground.')} if th == 'day' else {}),
       'lit': c(e['lit'], 'NEW. Fill of a selected item that sits on glass (sidebar row, tab, segment). A fill, not a second blur.'),
       'veil': c(e['veil'], 'NEW. The bottom scroll edge at full strength: the ground colour at 72%, under a 10 px blur. Only glass sits on it.'),
       'veilGlass': c(e['veilGlass'], 'NEW. The top scroll edge on the side of the bar that holds only glass controls: the ground at 50%.'),
       'depth': c(e['depth'], 'NEW. Soft inner shade gathered at the bottom of a glass shape: inset 0 -10px 14px -12px.'),
       'veilText': c(e['veilText'], 'NEW. The top scroll edge at full strength: the ground colour at 86%, because the title and the dateline sit on it bare.'),
     },
     'surface': {
       'groundTop': c(e['groundTop'], 'NEW. Top stop of the ground light. The pane runs from this to surface.ground over its first 320 px.'),
       'scrimSheet': c(e['scrimSheet'], 'NEW. Scrim under a modal sheet (D1 12.6 used this as a literal).'),
     },
     'shadow': {
       'glass': sh(e['shadowGlass'], 'CHANGED: a contact shadow and an ambient shadow instead of one soft drop.'),
       'glassLift': sh(e['shadowLift'], 'NEW. Menus, popovers and sheets: glass that has left its bar.'),
       'lit': sh(e['litEdge'], 'NEW. Edges of a lit selected item.'),
       'sheet': sh(e['shadowSheet'], 'CHANGED slightly: quieter ring, shorter throw' + ('.' if th == 'day' else ', and a 1 px top light so a sheet reads as raised at night.')),
     },
    }

T = {
 '$schema': 'https://tr.designtokens.org/format/',
 '$description': 'Parley design tokens v5.1 "glass": additions and overrides on top of tokens-v4.json and tokens-v5.json. Load v4, then v5, then this. Every value here appears with the same name in design/tokens-v5.1.css.',
 'color': {'day': theme('day'), 'night': theme('night')},
 'glass': {
   'blurClear': dim(f"{V['blur']['clear']}px", 'NEW. Small icon-only controls need less blur to read as glass.'),
   'blurEdge': dim(f"{V['blur']['edge']}px", 'NEW. Scroll edge blur. v4 used 6 px as a literal.'),
   'brightness': {'day': c('100%', 'NEW. Backdrop brightness inside the glass filter.', 'number'), 'night': c('72%', 'NEW. Night glass dims what passes under it so light content cannot wash out the labels.', 'number')},
   'sheenStop': c('46%', 'NEW. Where the sheen reaches zero.', 'number'),
   'rim': dim('1px', 'NEW. Width of the gradient rim.'),
   'scrollEdgeTop': {'iphone': dim('34px', 'NEW. How far the top scroll edge runs below the bar. It starts at the top of the screen.'), 'mac': dim('24px', 'NEW. Below the 64 px bar: 88 in all.')},
   'scrollEdgeBottom': {'iphone': dim('112px', 'NEW. Height of the bottom scroll edge, from the bottom of the screen; covers the dock or the tab bar. Full strength from 52% down.'), 'mac': dim('76px')},
   'scrollEdgeBottomCapsule': {'iphone': dim('158px', 'NEW. The same edge while a capsule sits above the field. The capsule itself is in the ramp, which is why it carries ink 1 only.'), 'mac': dim('118px')},
   'scrollEdgeDistance': dim('24px', 'NEW. The edge goes from clear to full strength over the first 24 px of scroll.'),
   'aura': {'day': num(E['day']['aura'], 'NEW name for a v4 literal (0.20): strength of the floor aura behind the top bar. Lower, because glass now multiplies it.'), 'night': num(E['night']['aura'])},
   'budget': {'layers': num(8, 'NEW. Most backdrop-filter layers on screen at once (web and Tauri).'), 'wide': num(3, 'NEW. Most layers wider than 400 px at once.')},
 },
 'radius': {
   'pressMenuRow': dim('17px', 'NEW. Rows inside the 22 px long-press menu with 5 padding.'),
   'pickerCell': dim('14px', 'NEW. Cells inside the 18 px reaction picker with 4 padding.'),
   'lit': {'sidebar': dim('8px', 'NEW. Same as radius.sidebarRow.'), 'segment': dim('12px', 'NEW. Lit segment inside a 15 px control with 3 padding.')},
   'sheetRimMac': dim('24px', 'NEW name. Outer radius of a Mac sheet with a 6 px rim around an 18 px panel (D1 12.6).'),
   'thumbWell': dim('6px', 'NEW. Preview well inside a Playground object (was 9).'),
 },
 'size': {
   'iconStrokeChrome': dim('1.5px', 'NEW. Rendered stroke of an 18 px icon beside a 400 to 500 label. Drawn with non-scaling stroke.'),
   'iconStrokeTab': dim('1.75px', 'NEW. Rendered stroke of a 22 px tab icon over a 600 label.'),
   'iconStrokeGlyph': dim('2px', 'NEW. Rendered stroke of a 12 to 15 px glyph inside a filled button (send, tick, add).'),
   'sheetRim': {'mac': dim('6px', 'NEW name for the D1 literal.'), 'iphone': dim('8px', 'NEW name for the v4 literal.')},
 },
 'type': {
   'tabLabel': {'tracking': c('0.012em', 'NEW. Small 600 labels open up a little on glass.', 'number')},
   'sectionLabel': {'tracking': c('-0.004em', 'NEW.', 'number')},
   'numerals': {'prose': c('lining proportional', 'NEW. Figures inside running speech: the face default, stated so nobody sets tabular on prose.', 'string'), 'data': c('lining tabular', 'NEW. Times, money and counts in rows, tables, meta and players.', 'string')},
 },
 'motion': {
   'scale': {'press': num(0.97, 'NEW name for the v4 literal.'), 'pressSmall': num(0.94, 'NEW. Controls 36 px and under: a 3% change is invisible at that size.'), 'menuFrom': num(0.96, 'NEW. A menu or popover grows from this, at its trigger.')},
   'duration': {'glassIn': dur('180ms', 'NEW. Glass appearing: opacity and scale only, never the blur radius.'), 'glassOut': dur('120ms', 'NEW. A close is shorter than its open.'), 'highlight': dur('120ms', 'NEW. The specular edge brightening under a press.')},
   'spring': {'lens': c('stiffness 500, damping 40, mass 1', 'NEW. The lit selection sliding between tabs or segments. Same numbers as spring.tab; no bounce.', 'string'),
              'sheet': c('stiffness 380, damping 36, mass 1', 'NEW name. A sheet rising or settling after a drag.', 'string')},
 },
}

OVERRIDES = ['color.day.glass.edge', 'color.night.glass.regular', 'color.day.shadow.glass', 'color.night.shadow.glass', 'color.day.shadow.sheet', 'color.night.shadow.sheet']

def flat(n, p='', o=None):
    o = {} if o is None else o
    if isinstance(n, dict) and '$value' in n: o[p] = n['$value']; return o
    for k, v in n.items():
        if not k.startswith('$'): flat(v, f'{p}.{k}' if p else k, o)
    return o
def kebab(n): return '--' + re.sub(r'([a-z0-9])([A-Z])', r'\1-\2', n.replace('.', '-')).lower()

F = flat(T)
def css():
    L = ['/* Parley design tokens v5.1 "glass": additions and overrides on top of tokens-v4.css and tokens-v5.css.',
         '   Import v4, then v5, then this file. Generated with design/tokens-v5.1.json by design/directions/v5/src/glass_tokens.py;',
         '   the two match name for name.',
         '   Overrides: ' + ', '.join(kebab(n) for n in OVERRIDES) + '. Everything else is new. */', '', ':root {']
    L += [f'  {kebab(n)}: {v};' for n, v in F.items()]
    L += ['}', '']
    themed = sorted({n.split('.', 2)[0] + '.' + n.split('.', 2)[2] for n in F if n.startswith('color.day.') or n.startswith('color.night.')})
    def alias(th, ind): return [f'{ind}{kebab(n)}: var({kebab(n.replace("color.", f"color.{th}.", 1))});' for n in themed] + \
        [f'{ind}--glass-brightness-now: var(--glass-brightness-{th});', f'{ind}--glass-aura-now: var(--glass-aura-{th});']
    L += [':root,', ':root[data-theme="day"] {'] + alias('day', '  ') + ['}', '']
    L += ['@media (prefers-color-scheme: dark) {', '  :root:not([data-theme="day"]) {'] + alias('night', '    ') + ['  }', '}', '']
    L += [':root[data-theme="night"] {'] + alias('night', '  ') + ['}', '']
    L += ['/* The composite recipes. A client that cannot use these strings builds the same thing from the parts above. */',
          ':root {',
          '  --glass-filter: blur(var(--glass-blur)) saturate(var(--glass-saturate)) brightness(var(--glass-brightness-now));',
          '  --glass-filter-clear: blur(var(--glass-blur-clear)) saturate(var(--glass-saturate)) brightness(var(--glass-brightness-now));',
          '  --glass-filter-thick: blur(var(--glass-blur-thick)) saturate(var(--glass-saturate)) brightness(var(--glass-brightness-now));',
          '  --glass-sheen: linear-gradient(180deg, var(--color-glass-sheen) 0%, transparent var(--glass-sheen-stop));',
          '  --glass-rim-gradient: linear-gradient(180deg, var(--color-glass-rim-top) 0%, var(--color-glass-rim-side) 50%, var(--color-glass-rim-bottom) 100%);',
          '  --glass-edges: inset 0 1px 0 var(--color-glass-highlight), inset 0 -1px 0 var(--color-glass-shade), inset 0 -10px 14px -12px var(--color-glass-depth), 0 0 0 0.5px var(--color-glass-edge), var(--color-shadow-glass);',
          '  --glass-edges-lift: inset 0 1px 0 var(--color-glass-highlight), inset 0 -1px 0 var(--color-glass-shade), inset 0 -10px 14px -12px var(--color-glass-depth), 0 0 0 0.5px var(--color-glass-edge), var(--color-shadow-glass-lift);',
          '}', '',
          '/* No backdrop-filter (old WebKit, some embedded views): glass becomes its solid twin and keeps every edge. */',
          '@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {',
          '  :root {', '    --color-glass-clear: var(--color-glass-solid-clear);', '    --color-glass-regular: var(--color-glass-solid);', '    --color-glass-field: var(--color-glass-solid-field);',
          '    --color-glass-thick: var(--color-glass-solid-thick);', '    --color-glass-window: var(--color-glass-solid);', '    --color-glass-veil: var(--color-surface-ground);', '    --color-glass-veil-text: var(--color-surface-ground);', '    --color-glass-veil-glass: var(--color-surface-ground);', '    --color-glass-sheen: transparent;', '  }', '}', '',
          '/* Reduce Transparency: v4 already swaps regular, thick and window. v5.1 adds its own materials, the veil and the sheen. */',
          '@media (prefers-reduced-transparency: reduce) {',
          '  :root {', '    --color-glass-clear: var(--color-glass-solid-clear);', '    --color-glass-field: var(--color-glass-solid-field);', '    --color-glass-veil: var(--color-surface-ground);', '    --color-glass-veil-text: var(--color-surface-ground);', '    --color-glass-veil-glass: var(--color-surface-ground);',
          '    --color-glass-sheen: transparent;', '    --color-glass-lit: var(--color-surface-sheet);', '    --glass-blur-clear: 0px;', '    --glass-blur-edge: 0px;', '    --glass-aura-now: 0;', '  }', '}', '',
          '/* Increase Contrast: glass goes solid, the gradient rim becomes one 1 px ink 3 line, the sheen and the aura go. */',
          '@media (prefers-contrast: more) {',
          '  :root,', '  :root[data-theme] {', '    --color-glass-clear: var(--color-glass-solid-clear);', '    --color-glass-regular: var(--color-glass-solid);', '    --color-glass-field: var(--color-glass-solid-field);',
          '    --color-glass-thick: var(--color-glass-solid-thick);', '    --color-glass-veil: var(--color-surface-ground);', '    --color-glass-veil-text: var(--color-surface-ground);', '    --color-glass-veil-glass: var(--color-surface-ground);', '    --color-glass-sheen: transparent;',
          '    --color-glass-rim-top: var(--color-ink-3);', '    --color-glass-rim-side: var(--color-ink-3);', '    --color-glass-rim-bottom: var(--color-ink-3);', '    --color-glass-edge: var(--color-ink-3);',
          '    --color-glass-lit: var(--color-surface-sheet);', '    --glass-aura-now: 0;', '  }', '}', '',
          '/* Reduce Motion: glass arrives as a cut or a short fade; the lens jumps. */',
          '@media (prefers-reduced-motion: reduce) {', '  :root {', '    --motion-scale-press: 1;', '    --motion-scale-press-small: 1;', '    --motion-scale-menu-from: 1;', '    --motion-duration-glass-in: 120ms;', '    --motion-duration-highlight: 0ms;', '  }', '}', '']
    return '\n'.join(L)

def check():
    def load(f): return flat(json.load(open(os.path.join(DESIGN, f))))
    v4, v5 = load('tokens-v4.json'), load('tokens-v5.json')
    assert len(v4) == 156 and len(v5) == 132, (len(v4), len(v5))
    hit = sorted(n for n in F if n in v4 or n in v5)
    assert hit == sorted(OVERRIDES), ('override list is wrong', hit)
    same = [n for n in hit if (v5.get(n, v4.get(n))) == F[n]]
    assert not same, ('listed as override but unchanged', same)
    # a leaf here must not sit where v4 or v5 has a branch, or the other way round
    for n in F:
        for base in (v4, v5):
            assert not any(k.startswith(n + '.') or n.startswith(k + '.') for k in base), ('shape clash', n)
    out = css()
    names = set(re.findall(r'^  (--[a-z0-9-]+):', out.split('}')[0], re.M))
    assert names == {kebab(n) for n in F}, names ^ {kebab(n) for n in F}
    old = open(os.path.join(DESIGN, 'tokens-v4.css')).read() + open(os.path.join(DESIGN, 'tokens-v5.css')).read()
    for n in F:
        if n not in OVERRIDES: assert (kebab(n) + ':') not in old, ('css name already exists', n)
    return len(F), len(hit)

if __name__ == '__main__':
    n, o = check()
    json.dump(T, open(os.path.join(DESIGN, 'tokens-v5.1.json'), 'w'), indent=2, ensure_ascii=False); open(os.path.join(DESIGN, 'tokens-v5.1.json'), 'a').write('\n')
    open(os.path.join(DESIGN, 'tokens-v5.1.css'), 'w').write(css())
    print(f'{n} names: {n - o} new, {o} overrides')
    if '--list' in sys.argv:
        for k, v in F.items(): print(('* ' if k in OVERRIDES else '  ') + k, '=', v)
