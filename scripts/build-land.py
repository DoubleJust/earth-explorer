"""
把 Natural Earth 1:110m 陸地（world-atlas 的 land-110m.json，TopoJSON）轉成 public/land-110m.json：
[[lon,lat, lon,lat, ...], ...] 每個外環一個扁平陣列，座標取到 0.1°。只用在匯出「飛行護照」的世界地圖。

資料來源：Natural Earth（公共領域），透過 https://cdn.jsdelivr.net/npm/world-atlas@2/land-110m.json
用法：python -I scripts/build-land.py <land-110m.json> public/land-110m.json
"""
import json
import sys


def main(src: str, dst: str) -> None:
    topo = json.load(open(src, encoding='utf-8'))
    sx, sy = topo['transform']['scale']
    tx, ty = topo['transform']['translate']
    arcs = []
    for arc in topo['arcs']:
        x = y = 0
        pts = []
        for dx, dy in arc:
            x += dx
            y += dy
            pts.append((x * sx + tx, y * sy + ty))
        arcs.append(pts)

    def ring(idx):
        out = []
        for i in idx:
            pts = arcs[i] if i >= 0 else arcs[~i][::-1]
            out.extend(pts if not out else pts[1:])
        return out

    rings = []
    for geom in topo['objects']['land']['geometries']:
        polys = geom['arcs'] if geom['type'] == 'MultiPolygon' else [geom['arcs']]
        for poly in polys:
            for r in poly:
                flat = []
                for lon, lat in ring(r):
                    flat += [round(lon, 1), round(lat, 1)]
                if len(flat) >= 8:
                    rings.append(flat)
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump(rings, f, separators=(',', ':'))
    print(f'{len(rings)} rings -> {dst}')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
