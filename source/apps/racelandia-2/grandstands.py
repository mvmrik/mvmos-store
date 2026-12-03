"""Spectator stands of the own circuit.

A stand is glued to the track: it is a stretch of the lap (from t0 to t1, as shares of the lap length) on the
inside or the outside of the circuit, a number of rows and a kind. Its footprint is a ribbon that follows the
track, so reshaping the circuit moves its stands with it. Capacity and price come from the footprint.
The 3D view still draws plain rectangles, so a stand is also cut into short pieces (x, y, angle, length, depth).
"""
import bisect
import math
import re

KINDS = ('seated', 'free', 'vip')
SIDES = ('in', 'out')
MIN_LENGTH = 10.0
ROW_MAX = {'seated': 50, 'free': 40, 'vip': 4}   # the highest real stand has about fifty rows; standing banks are metres deep, VIP buildings a few floors
MAX_STANDS = 40
PIECE = 18.0           # metres of one drawn piece
APART = 40             # track points; stands closer along the track are only compared by their range


def dimensions(kind, length, rows):
    depth = rows * {'seated': .85, 'free': 1., 'vip': 4.}[kind] + (3 if kind == 'seated' else 0)
    capacity = {'seated': lambda: math.floor(length / .5) * rows,
                'free': lambda: math.floor(length * depth * 2),
                'vip': lambda: math.floor(length / 2) * rows}[kind]()
    return depth, capacity


def bounds(own):
    # The circuit's land parcel, including 500 metres of surrounding buildable land.
    pts = own['points']
    return dict(min_x=min(p[0] for p in pts) - 500, max_x=max(p[0] for p in pts) + 500,
                min_y=min(p[1] for p in pts) - 500, max_y=max(p[1] for p in pts) + 500)


def pit_area(own):
    pts = own['points']
    i = round(own.get('start', 0) * len(pts) / max(1, round(own['length'] / 3))) % len(pts)
    a, b = pts[(i - 5) % len(pts)], pts[(i + 5) % len(pts)]
    return dict(x=pts[i][0], y=pts[i][1], angle=math.atan2(b[1] - a[1], b[0] - a[0]), length=750, depth=150)


def _in_pit(pit, x, y):
    c, n = math.cos(pit['angle']), math.sin(pit['angle'])
    dx, dy = x - pit['x'], y - pit['y']
    return abs(dx * c + dy * n) <= pit['length'] / 2 and abs(-dx * n + dy * c) <= pit['depth'] / 2


class Frame:
    """Arc length, directions and the inside of a closed track."""

    def __init__(self, own):
        self.pts = pts = [tuple(p) for p in own['points']]
        n = self.n = len(pts)
        self.cum = [0.0]
        for i in range(n):
            self.cum.append(self.cum[-1] + math.dist(pts[i], pts[(i + 1) % n]))
        self.total = self.cum[-1]
        area = sum(pts[i][0] * pts[(i + 1) % n][1] - pts[(i + 1) % n][0] * pts[i][1] for i in range(n))
        self.ccw = area > 0
        self.tan = []
        for i in range(n):
            a, b = pts[(i - 1) % n], pts[(i + 1) % n]
            d = math.dist(a, b) or 1.0
            self.tan.append(((b[0] - a[0]) / d, (b[1] - a[1]) / d))

    def index(self, t):
        return min(self.n, max(0, bisect.bisect_left(self.cum, t * self.total)))

    def normal(self, i, side):
        tx, ty = self.tan[i % self.n]
        left = (-ty, tx)
        inside = left if self.ccw else (-left[0], -left[1])
        return inside if side == 'in' else (-inside[0], -inside[1])


def _grid(pts, cell):
    g = {}
    for i, p in enumerate(pts):
        g.setdefault((int(p[0] // cell), int(p[1] // cell)), []).append(p)
    return g


def _near(grid, cell, x, y, limit):
    cx, cy = int(x // cell), int(y // cell)
    for gx in (cx - 1, cx, cx + 1):
        for gy in (cy - 1, cy, cy + 1):
            for q in grid.get((gx, gy), ()):
                if (q[0] - x) ** 2 + (q[1] - y) ** 2 < limit * limit:
                    return True
    return False


def build(own, raw):
    """Check the stands drawn on a circuit. -> (stands, pieces, seats, error)."""
    if raw in (None, ''):
        raw = []
    if not isinstance(raw, list) or len(raw) > MAX_STANDS:
        return None, None, None, 'stand_invalid'
    fr = Frame(own)
    land = bounds(own)
    pit = pit_area(own)
    road = own['width'] / 2 + own.get('runoff', 18) + 3
    cell = 40.0
    grid = _grid(fr.pts, cell)
    stands, pieces, ids = [], [], set()
    for item in raw:
        if not isinstance(item, dict):
            return None, None, None, 'stand_invalid'
        ident, kind, side = item.get('id'), item.get('kind'), item.get('side')
        if not isinstance(ident, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,80}', ident) or ident in ids or kind not in KINDS or side not in SIDES:
            return None, None, None, 'stand_invalid'
        vals = []
        for key in ('t0', 't1', 'rows'):
            v = item.get(key)
            if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
                return None, None, None, 'stand_invalid'
            vals.append(v)
        t0, t1, rows = vals
        if not (0 <= t0 < t1 <= 1) or rows < 1 or rows != int(rows):
            return None, None, None, 'stand_invalid'
        if rows > ROW_MAX[kind]:
            return None, None, None, 'stand_rows'
        rows = int(rows)
        i0, i1 = fr.index(t0), fr.index(t1)
        if i1 - i0 < 2:
            return None, None, None, 'stand_short'
        length = fr.cum[i1] - fr.cum[i0]
        if length < MIN_LENGTH:
            return None, None, None, 'stand_short'
        depth, capacity = dimensions(kind, length, rows)
        if not 0 < capacity <= 2 ** 53 - 1:
            return None, None, None, 'stand_invalid'
        inner, mid, outer = [], [], []
        for j in range(i0, i1 + 1):
            p = fr.pts[j % fr.n]
            nx, ny = fr.normal(j, side)
            inner.append((p[0] + nx * road, p[1] + ny * road))
            mid.append((p[0] + nx * (road + depth / 2), p[1] + ny * (road + depth / 2)))
            outer.append((p[0] + nx * (road + depth), p[1] + ny * (road + depth)))
        for x, y in inner + mid + outer:
            if not (land['min_x'] <= x <= land['max_x'] and land['min_y'] <= y <= land['max_y']):
                return None, None, None, 'stand_land'
        for x, y in inner + mid + outer:
            if _in_pit(pit, x, y):
                return None, None, None, 'stand_pit'
            if _near(grid, cell, x, y, road - 1.0):
                return None, None, None, 'stand_track'
        s = dict(id=ident, kind=kind, side=side, t0=round(t0, 5), t1=round(t1, 5), rows=rows, length=round(length, 1),
                 depth=round(depth, 2), capacity=capacity, i0=i0, i1=i1,
                 poly=[[round(x, 1), round(y, 1)] for x, y in inner + outer[::-1]], _mid=mid)
        ids.add(ident)
        stands.append(s)
    for a in range(len(stands)):
        for b in range(a):
            A, B = stands[a], stands[b]
            if A['side'] == B['side'] and A['t0'] < B['t1'] and B['t0'] < A['t1']:
                return None, None, None, 'stand_overlap'
            if A['_mid'] and B['_mid']:
                lim = (A['depth'] + B['depth']) / 2 + 1.0
                ax = [p[0] for p in A['_mid']]; ay = [p[1] for p in A['_mid']]
                bx = [p[0] for p in B['_mid']]; by = [p[1] for p in B['_mid']]
                if min(ax) > max(bx) + lim or max(ax) < min(bx) - lim or min(ay) > max(by) + lim or max(ay) < min(by) - lim:
                    continue
                for ia, pa in enumerate(A['_mid']):
                    for ib, pb in enumerate(B['_mid']):
                        gap = abs((A['i0'] + ia) - (B['i0'] + ib))
                        gap = min(gap, fr.n - gap)
                        if gap > APART and (pa[0] - pb[0]) ** 2 + (pa[1] - pb[1]) ** 2 < lim * lim:
                            return None, None, None, 'stand_overlap'
    for s in stands:
        mid = s.pop('_mid')
        i0, i1 = s.pop('i0'), s.pop('i1')
        step = max(1, round(PIECE / (fr.total / fr.n)))
        j = i0
        while j < i1:
            k = min(step, i1 - j)
            c = j - i0 + k // 2
            x, y = mid[c]
            nx, ny = fr.normal(j + k // 2, s['side'])
            # the back of a piece (the high rows) is on its right, away from the track
            angle = math.atan2(nx, -ny) % (2 * math.pi)
            plen = fr.cum[j + k] - fr.cum[j]
            _, pcap = dimensions(s['kind'], plen, s['rows'])
            pieces.append(dict(id=s['id'], kind=s['kind'], x=round(x, 2), y=round(y, 2), angle=round(angle, 5), length=round(plen, 2),
                               rows=s['rows'], depth=s['depth'], capacity=pcap))
            j += k
    seats = {k: sum(s['capacity'] for s in stands if s['kind'] == k) for k in KINDS}
    return stands, pieces, seats, None


def migrate(own):
    """Stands saved as free rectangles (x, y, angle) become stands of the track: the nearest stretch, on the nearer side."""
    old = own.get('grandstands') or []
    if own.get('stands') is not None or not old or not own.get('points') or 'angle' not in old[0]:
        return own
    fr = Frame(own)
    stands = []
    for s in old:
        try:
            i = min(range(fr.n), key=lambda k: (fr.pts[k][0] - s['x']) ** 2 + (fr.pts[k][1] - s['y']) ** 2)
            nx, ny = fr.normal(i, 'in')
            side = 'in' if (s['x'] - fr.pts[i][0]) * nx + (s['y'] - fr.pts[i][1]) * ny > 0 else 'out'
            half = s['length'] / 2
            a = fr.cum[i] - half
            t0 = max(0.0, a / fr.total); t1 = min(1.0, (a + s['length']) / fr.total)
            if t1 - t0 > 0:
                stands.append(dict(id=s['id'], kind=s['kind'], side=side, t0=t0, t1=t1, rows=max(1, min(ROW_MAX[s['kind']], int(s['rows'])))))
        except (KeyError, TypeError, ValueError):
            continue
    out = dict(own, stands=stands)
    built, pieces, seats, error = build(out, stands)
    if error:
        out.update(stands=[], grandstands=[], seats={k: 0 for k in KINDS})
    else:
        out.update(stands=[{k: s[k] for k in ('id', 'kind', 'side', 't0', 't1', 'rows')} for s in built], grandstands=pieces, seats=seats)
    return out
