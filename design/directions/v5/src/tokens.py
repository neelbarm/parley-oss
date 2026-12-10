import json, re, os
def c(v, d=None, t='color'):
    o = {'$value': v, '$type': t}
    if d: o['$description'] = d
    return o
def dim(v, d=None): return c(v, d, 'dimension')
def dur(v, d=None): return c(v, d, 'duration')
def num(v, d=None): return c(v, d, 'number')
slip_day = dict(muse='#F5E8F6', instinct='#E3F2E7', duet='#FBEAE2', dots='#E1EEF8', host='#FFFFFF', owner='#1C3A9E')
edge_day = dict(muse='#DDB9DE', instinct='#A9D3B8', duet='#EBBFAE', dots='#A8CBE3', host='rgba(12, 22, 32, 0.12)')
slip_night = dict(muse='#33284A', instinct='#173B32', duet='#43281F', dots='#153650', host='#1B2838', owner='#A4B6FF')
edge_night = dict(muse='#5C447A', instinct='#27614F', duet='#754535', dots='#245A80', host='rgba(234, 240, 245, 0.14)')
desc = dict(muse='Orchid paper, pushed toward violet so it never reads as Duet.', instinct='Green paper, pushed toward yellow-green so it never reads as Dots.', duet='Peach paper.', dots='Blue paper, pushed away from Instinct green.', host='Host is the app: plain sheet, no hue.', owner='Your slip: solid owner ink. The only filled slip, the only one on the right.')
def theme(slip, edge, quote, oq, on2):
    return {
        'slip': {k: c(v, desc[k]) for k, v in slip.items()},
        'slipEdge': {k: c(v, '1 px inset edge of the slip, same hue at mid strength.') for k, v in edge.items()},
        'slipQuote': {'agent': c(quote, 'Fill of a quote, inline code or other inset inside an agent or Host slip.'), 'owner': c(oq, 'Fill of a quote inside your slip.')},
        'owner': {'onSoft': c(on2, 'Secondary text on your slip (quoted words).')},
    }
T = {
 '$schema': 'https://tr.designtokens.org/format/',
 '$description': 'Parley design tokens v5: additions and changes on top of design/tokens-v4.json. Load v4 first, then this. Every value here appears with the same name in design/tokens-v5.css.',
 'color': {
   'day': theme(slip_day, edge_day, 'rgba(12, 22, 32, 0.055)', 'rgba(255, 255, 255, 0.14)', 'rgba(255, 255, 255, 0.78)'),
   'night': theme(slip_night, edge_night, 'rgba(234, 240, 245, 0.08)', 'rgba(15, 23, 32, 0.12)', 'rgba(15, 23, 32, 0.74)'),
 },
 'type': {
   'slipProse': {'iphone': {'family': c('{font.family.read}', None, 'fontFamily'), 'size': dim('17px'), 'leading': dim('25px', 'CHANGED from 26: the paper frames the lines.'), 'weight': num(400)}, 'mac': {'family': c('{font.family.read}', None, 'fontFamily'), 'size': dim('16.5px'), 'leading': dim('25px', 'CHANGED from 26.'), 'weight': num(400)}},
   'slipQuote': {'family': c('{font.family.read}', None, 'fontFamily'), 'size': dim('14px'), 'leading': dim('20px'), 'weight': num(400)},
   'tabLabel': {'family': c('{font.family.ui}', None, 'fontFamily'), 'size': dim('10.5px'), 'leading': dim('12px'), 'weight': num(600)},
   'sectionLabel': {'family': c('{font.family.ui}', None, 'fontFamily'), 'size': dim('13px'), 'leading': dim('18px'), 'weight': num(600)},
   'node': {'family': c('{font.family.read}', None, 'fontFamily'), 'size': dim('14.5px'), 'leading': dim('18px'), 'weight': num(400)},
   'nodeBranch': {'family': c('{font.family.read}', None, 'fontFamily'), 'size': dim('15.5px'), 'leading': dim('18px'), 'weight': num(560)},
   'nodeOutline': {'family': c('{font.family.read}', None, 'fontFamily'), 'size': dim('16px'), 'leading': dim('21px'), 'weight': num(400)},
   'todo': {'family': c('{font.family.read}', None, 'fontFamily'), 'size': dim('16.5px'), 'leading': dim('22px'), 'weight': num(400)},
   'deskLead': {'family': c('{font.family.read}', None, 'fontFamily'), 'size': dim('19px'), 'leading': dim('24px'), 'weight': num(500)},
   'headline': {'family': c('{font.family.read}', None, 'fontFamily'), 'size': dim('16px'), 'leading': dim('21px'), 'weight': num(500)},
   # D1, named by the B3/B5 follow-up round.
   'question': {'mac': {'family': c('{font.family.read}', None, 'fontFamily'), 'size': dim('17px'), 'leading': dim('24px'), 'weight': num(500)}, 'iphone': {'family': c('{font.family.read}', None, 'fontFamily'), 'size': dim('17.5px'), 'leading': dim('24px'), 'weight': num(500)}},
   'deskLeadPage': {'mac': {'family': c('{font.family.read}', None, 'fontFamily'), 'size': dim('25px'), 'leading': dim('31px'), 'weight': num(500)}, 'iphone': {'family': c('{font.family.read}', None, 'fontFamily'), 'size': dim('23px'), 'leading': dim('29px'), 'weight': num(500)}},
   'headlinePage': {'family': c('{font.family.read}', None, 'fontFamily'), 'size': dim('19px'), 'leading': dim('24px'), 'weight': num(500)},
 },
 'radius': {
   'slip': dim('18px', 'Far corners of a slip.'),
   'slipJoin': dim('8px', 'Speaker-side corners between slips of one group.'),
   'slipSpeaker': dim('5px', 'The one tight corner: top-left on the first agent slip, bottom-right on your last.'),
   'slipQuote': dim('10px'),
   'reaction': dim('12px'),
   'node': dim('10px'), 'nodeBranch': dim('11px'), 'nodeRoot': dim('14px'),
   'tabBar': dim('31px', 'iPhone tab bar capsule, 62 high; items 26 (31 minus 5 padding).'),
   'tabItem': dim('26px'),
   'sidebarRow': dim('8px'),
   'thumb': dim('7px'),
   'optionRow': dim('10px', 'D1: question option and reply field.'),
   'picker': dim('18px', 'D1: reaction picker capsule.'),
   'pressMenu': dim('22px', 'D1: iPhone long-press menu.'),
 },
 'space': {
   'inTurn': dim('4px', 'CHANGED from 5: name line to first slip.'),
   'inGroup': dim('3px', 'Between slips of one speaker.'),
   'ownerGroupGap': dim('18px'),
   'slipToCard': dim('6px', 'A slip and the sheet attached under it.'),
   'betweenSpeakers': {'iphone': dim('18px', 'CHANGED from 26.'), 'mac': dim('18px', 'CHANGED from 22.')},
   'slipPadX': {'iphone': dim('14px'), 'mac': dim('15px')},
   'slipPadTop': dim('8px'), 'slipPadBottom': dim('9px'),
   'markGutter': dim('30px', 'Mac: column that holds the 18 px mark beside each group. Replaces the 132 margin column.'),
   'threadColumn': dim('728px', 'Mac: max width of the centred thread, gutter included.'),
   'slipMax': {'iphone': dim('318px'), 'mac': dim('592px', '560 measure plus padding.')},
   'ownerSlipMax': {'iphone': dim('296px'), 'mac': dim('520px')},
   'sidebar': dim('224px', 'CHANGED from 232.'),
   'tabBarInset': dim('14px'), 'tabBarBottom': dim('22px'),
   'nodeGap': dim('9px'), 'branchGap': dim('30px'),
 },
 'size': {
   'mark': {'gutter': dim('18px')},
   'tabBar': dim('62px'), 'tabIcon': dim('22px'),
   'reaction': dim('24px'),
   'key': {'sidebarRoom': dim('13px', 'CHANGED from 14 overlapping by 4: member keys in a sidebar room row, 3 px apart.')},
   'node': dim('32px'), 'nodeBranch': dim('36px'), 'nodeRoot': dim('46px'),
   'newRing': dim('2px', 'Full-hue ring on a node you have not seen.'),
   'thumb': {'width': dim('64px'), 'height': dim('42px')},
   'playButton': {'iphone': dim('44px'), 'mac': dim('36px')},
   'optionRow': {'mac': dim('36px', 'D1: question option and reply field height.'), 'iphone': dim('44px')},
   'needOption': {'mac': dim('30px', 'D1: options inline in Needs you.'), 'iphone': dim('36px')},
   'pickerCell': {'width': dim('52px', 'D1: reaction picker cell.'), 'height': dim('46px'), 'menuWidth': dim('48px', 'Inside the iPhone long-press menu.'), 'menuHeight': dim('52px')},
   'readLineMax': {'mac': dim('440px', 'D1: read line measure.'), 'iphone': dim('296px')},
   'light': {'halo': dim('2px', 'D1: the Reading light halo.'), 'haloOpacity': num(0.24, 'Halo ink at 24%.')},
   'doctorSheet': dim('540px', 'D1: Mac doctor sheet width.'),
   'pressMenu': dim('262px', 'D1: iPhone long-press menu width.'),
 },
 'motion': {
   'spring': {
     'slip': c('stiffness 420, damping 34, mass 1', 'A slip arriving or your slip sending. Settles in about 240 ms, no visible bounce.', 'string'),
     'tab': c('stiffness 500, damping 40, mass 1', 'Tab selection capsule sliding between items.', 'string'),
     'canvas': c('stiffness 260, damping 30, mass 1', 'Map pan, zoom and re-layout. Interruptible.', 'string'),
     'node': c('stiffness 380, damping 28, mass 1', 'A node dropping after a drag.', 'string'),
   },
   'duration': {
     'slipIn': dur('220ms', 'Slip rises 6 px and fades in.'),
     'slipFill': dur('240ms', 'The dashed floor outline takes its paper colour when the first word lands.'),
     'reaction': dur('180ms'),
     'tabSwitch': dur('200ms', 'Cross-fade between tabs.'),
     'nodeIn': dur('240ms', 'A node from a batch scales from 0.94 and fades in.'),
     'nodeStagger': dur('40ms', 'Between nodes of one batch, capped at 8 steps.'),
     'edgeDraw': dur('280ms', 'An edge draws from parent to child.'),
     'ringFade': dur('600ms', 'New ring fading after Mark seen.'),
     'versionScrub': dur('160ms', 'Cross-fade between map versions while scrubbing.'),
     'check': dur('200ms', 'A to-do box filling and the row dimming.'),
     'rowOut': dur('140ms', 'D1: a resolved Needs you row leaving.'),
   },
 },
}
json.dump(T, open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','..','tokens-v5.json'), 'w'), indent=2, ensure_ascii=False)
def kebab(s): return re.sub(r'([a-z0-9])([A-Z])', r'\1-\2', s).lower()
flat = []
def walk(o, path):
    if '$value' in o:
        v = o['$value']
        if isinstance(v, str) and v.startswith('{'): v = 'var(--' + '-'.join(kebab(p) for p in v.strip('{}').split('.')) + ')'
        flat.append(('-'.join(kebab(p) for p in path), v)); return
    for k, v in o.items():
        if not k.startswith('$'): walk(v, path + [k])
walk(T, [])
out = ['/* Parley design tokens v5: additions and changes on top of design/tokens-v4.css. Import v4 first, then this file.',
       '   Generated alongside design/tokens-v5.json; the two match name for name.',
       '   Changed from v4: --space-in-turn (5 to 4), --space-between-speakers-iphone (26 to 18), --space-between-speakers-mac (22 to 18).',
       '   No longer used by v5: --space-margin-column, --space-margin-gap, --size-mark-margin. */', '', ':root {']
out += [f'  --{n}: {v};' for n, v in flat]
out += ['}', '']
themed = [n for n, _ in flat if n.startswith('color-day-')]
def block(th, indent='  '):
    return [f'{indent}--{n.replace("color-day-", "color-")}: var(--{n.replace("-day-", f"-{th}-")});' for n in themed]
out += [':root,', ':root[data-theme="day"] {'] + block('day') + ['}', '', '@media (prefers-color-scheme: dark) {', '  :root:not([data-theme="day"]) {'] + block('night', '    ') + ['  }', '}', '', ':root[data-theme="night"] {'] + block('night') + ['}', '',
  '/* Increase Contrast: slips keep their paper colour; the edge becomes the full agent hue. */',
  '@media (prefers-contrast: more) {', '  :root,', '  :root[data-theme] {'] + [f'    --color-slip-edge-{a}: var(--color-agent-{a});' for a in ['muse', 'instinct', 'duet', 'dots']] + ['    --color-slip-edge-host: var(--color-ink-3);', '  }', '}', '']
open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','..','tokens-v5.css'), 'w').write('\n'.join(out))
# verify
css = open(os.path.join(os.path.dirname(os.path.abspath(__file__)),'..','..','..','tokens-v5.css')).read()
missing = [n for n, v in flat if f'--{n}: {v};' not in css]
print(len(flat), 'tokens; missing in css:', missing)
