"""
從 OpenFlights 的 airlines.dat 產生 public/airlines.json（航班編號 → 航空公司名稱）。

資料來源：https://github.com/jpatokal/openflights （data/airlines.dat，Open Database License）
下載：https://raw.githubusercontent.com/jpatokal/openflights/master/data/airlines.dat

用法：python -I scripts/build-airlines.py <airlines.dat> public/airlines.json

OpenFlights 的航空公司資料多年沒更新，有些 IATA 代碼後來被新航空公司使用（例如 JX 現在是星宇航空），
所以下面 OVERRIDES 手動補上目前在營運、代碼已變更或缺漏的航空公司；它們優先於 OpenFlights。
輸出格式：{ "BR": ["EVA Air", "EVA"], ... }（IATA 兩碼 → [名稱, ICAO 三碼]）
只收有 ICAO 三碼且名稱正常的航空公司（OVERRIDES 一律收）。
"""
import csv
import json
import sys

OVERRIDES = {
    'JX': ('STARLUX Airlines', 'SJX'),
    'IT': ('Tigerair Taiwan', 'TTW'),
    'TR': ('Scoot', 'TGW'),
    'MM': ('Peach Aviation', 'APJ'),
    'UO': ('HK Express', 'HKE'),
    'HB': ('Greater Bay Airlines', 'HGB'),
    'ZG': ('ZIPAIR Tokyo', 'TZP'),
    'GK': ('Jetstar Japan', 'JJP'),
    'JQ': ('Jetstar Airways', 'JST'),
    'BX': ('Air Busan', 'ABL'),
    'LJ': ('Jin Air', 'JNA'),
    '7C': ('Jeju Air', 'JJA'),
    'TW': ("T'way Air", 'TWB'),
    'RS': ('Air Seoul', 'ASV'),
    'VJ': ('VietJet Air', 'VJC'),
    'VZ': ('Thai Vietjet Air', 'TVJ'),
    'AK': ('AirAsia', 'AXM'),
    'D7': ('AirAsia X', 'XAX'),
    'Z2': ('Philippines AirAsia', 'APG'),
    'FD': ('Thai AirAsia', 'AIQ'),
    'OD': ('Batik Air Malaysia', 'MXD'),
    'SL': ('Thai Lion Air', 'TLM'),
    '5J': ('Cebu Pacific', 'CEB'),
    'B7': ('UNI Air', 'UIA'),
    'AE': ('Mandarin Airlines', 'MDA'),
    'PC': ('Pegasus Airlines', 'PGT'),
    'EW': ('Eurowings', 'EWG'),
    'W6': ('Wizz Air', 'WZZ'),
    'U2': ('easyJet', 'EZY'),
    'FR': ('Ryanair', 'RYR'),
    'VY': ('Vueling', 'VLG'),
    'DY': ('Norwegian', 'NOZ'),
    'AY': ('Finnair', 'FIN'),
    'LX': ('SWISS', 'SWR'),
    'EK': ('Emirates', 'UAE'),
    'QR': ('Qatar Airways', 'QTR'),
    'JL': ('Japan Airlines', 'JAL'),
    'TP': ('TAP Air Portugal', 'TAP'),
    'SK': ('SAS', 'SAS'),
    'KL': ('KLM', 'KLM'),
    'IB': ('Iberia', 'IBE'),
    'EY': ('Etihad Airways', 'ETD'),
}


def main(src: str, dst: str) -> None:
    out: dict[str, list] = {}
    rows = list(csv.reader(open(src, encoding='utf-8', newline='')))
    # 先放停飛的，再用營運中的覆蓋；同一代碼有多家時，客運優先於貨運
    for active in ('N', 'Y'):
        for r in rows:
            iata = r[3].strip().upper()
            if r[7] != active or len(iata) != 2 or not iata.isalnum():
                continue
            name, icao = r[1].strip(), r[4].strip()
            icao = icao if len(icao) == 3 and icao.isalpha() else ''
            # 沒有 ICAO 代碼、名稱太短或就是代碼本身（例如 "ZZ": "Zz"）的多半是無效或測試資料，略過；
            # 否則亂打的航班編號會被認成某家航空公司
            if not icao or len(name) < 3 or name.upper() == iata or name.upper() == icao:
                continue
            old = out.get(iata)
            if old and active == 'Y' and old[2] == 'Y' and 'cargo' in name.lower():
                continue
            out[iata] = [name, icao, active]
    for k, (name, icao) in OVERRIDES.items():
        out[k] = [name, icao, 'Y']
    result = {k: v[:2] for k, v in sorted(out.items()) if v[2] == 'Y'}
    with open(dst, 'w', encoding='utf-8') as f:
        json.dump(result, f, ensure_ascii=False, separators=(',', ':'))
    print(f'{len(result)} airlines -> {dst}')


if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
