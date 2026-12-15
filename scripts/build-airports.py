"""
從 OurAirports 的 airports.csv 產生 public/airports.json（App 用的精簡機場表）。

資料來源：https://ourairports.com/data/ （公共領域，Public Domain）
下載：https://davidmegginson.github.io/ourairports-data/airports.csv

用法：python -I scripts/build-airports.py <airports.csv> public/airports.json

收錄條件：有 3 碼 IATA 代碼，且是大型／中型機場，或有定期航班的小型機場（排除已關閉、直升機場、水上機場）。
每筆格式：[IATA, 機場名稱, 城市, 國家代碼(ISO 3166-1), 緯度, 經度, 等級(3 大型/2 中型/1 小型)]
"""
import csv
import json
import sys

RANK = {'large_airport': 3, 'medium_airport': 2, 'small_airport': 1}


def main(src: str, dst: str) -> None:
    by_iata: dict[str, list] = {}
    with open(src, encoding='utf-8', newline='') as f:
        for r in csv.DictReader(f):
            iata = (r['iata_code'] or '').strip().upper()
            rank = RANK.get(r['type'])
            if len(iata) != 3 or not iata.isalpha() or rank is None:
                continue
            if rank == 1 and r['scheduled_service'] != 'yes':
                continue
            row = [
                iata,
                r['name'].strip(),
                (r['municipality'] or '').strip(),
                r['iso_country'],
                round(float(r['latitude_deg']), 4),
                round(float(r['longitude_deg']), 4),
                rank + (0.5 if r['scheduled_service'] == 'yes' else 0),
            ]
            old = by_iata.get(iata)
            if old is None or row[6] > old[6]:  # 同一個 IATA 碼重複時，留等級高的
                by_iata[iata] = row
    rows = sorted(by_iata.values(), key=lambda r: (-r[6], r[0]))
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump(rows, f, ensure_ascii=False, separators=(',', ':'))
    print(f'{len(rows)} airports -> {dst}')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
