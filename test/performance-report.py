"""Read only the structured measurement records emitted by performance.py."""
import json
import sys


def read_events(lines):
    events = []
    for line in lines:
        if line.startswith('{"event":') and line.endswith('\n'):
            events.append(json.loads(line))
    return events


def report(events):
    samples = [e for e in events if e['event'] == 'sample']
    runs = [e for e in events if e['event'] == 'latency']
    hours = [e for e in events if e['event'] == 'hour']
    soak = [s for s in samples if s['phase'] == 'soak']
    failed = any(e['event'] == 'fail' for e in events)
    complete = (not failed and events and events[-1]['event'] == 'pass'
                and events[-1]['mode'] == '--soak'
                and [e['completed'] for e in hours] == list(range(1, 25))
                and hours[-1]['elapsed_s'] >= 86400 and len(soak) == 1440
                and sum(r['phase'] == 'soak' for r in runs) == 24)
    print('# zCloud · Q5')
    print()
    status = 'FAIL' if failed else 'PASS' if complete else 'BELUM LENGKAP'
    print(f"Uji 24 jam **{status}** · {len(hours)}/24 jam lengkap · {len(soak)}/1440 sampel per menit.")
    if not events:
        return
    print(f"Rentang data {events[0]['utc']} hingga {events[-1]['utc']}.")
    print('HTTP internal melalui Caddy. PostgreSQL, worker dan Docker nyata. Tiga bot Starter sintetis.')
    for e in events:
        if e['event'] == 'provisioned':
            print(f"Ketiga langganan teramati aktif setelah {e['seconds']} detik.")
        if e['event'] == 'recovered':
            print(f"API kembali siap dan tiga akun terverifikasi dalam {e['seconds']} detik setelah perintah restart.")
        if e['event'] == 'soak_start':
            print(f"Awal periode 24 jam {e['utc']}.")
    if runs:
        print('\n## Latensi dalam milidetik\n')
        print('| Fase | Akhir UTC | Klien | Jumlah API | API p50 | API p95 | API maks | Web p95 |')
        print('|---|---|---:|---:|---:|---:|---:|---:|')
        for r in runs:
            a = r['api']
            print(f"| {r['phase']} | {r['utc']} | {r['clients']} | {a['n']} | {a['p50_ms']} | "
                  f"{a['p95_ms']} | {a['max_ms']} | {r['routes']['/']['p95_ms']} |")
    if not samples:
        return
    print('\n## Sumber daya per fase\n')
    print('CPU total QA memakai 100% per vCPU. RAM adalah memory.current termasuk cache. '
          'Nilai maksimum diambil dari sampel berkala. DB dan log menunjukkan perubahan ukuran dalam fase tersebut.')
    print('\n| Fase | Sampel | CPU QA maks | RAM QA maks MiB | Koneksi DB maks | Antrean maks | Δ DB KiB | Δ log KiB |')
    print('|---|---:|---:|---:|---:|---:|---:|---:|')
    for phase in dict.fromkeys(s['phase'] for s in samples):
        rows = [s for s in samples if s['phase'] == phase]
        cpu = max(sum(s['cpu_pct'].values()) for s in rows)
        mem = max(sum(s['memory_mib'].values()) for s in rows)
        db = (rows[-1]['pg_bytes'] - rows[0]['pg_bytes']) / 1024
        log = (rows[-1]['log_bytes'] - rows[0]['log_bytes']) / 1024
        print(f"| {phase} | {len(rows)} | {cpu:.1f}% | {mem:.1f} | {max(s['connections'] for s in rows)} | "
              f"{max(s['queue'] for s in rows)} | {db:.1f} | {log:.1f} |")
    if len(soak) >= 2:
        print('\n## RAM selama uji stabilitas dalam MiB\n')
        print('| Komponen | Awal | Maks | Terakhir |')
        print('|---|---:|---:|---:|')
        for name in soak[0]['memory_mib']:
            values = [s['memory_mib'][name] for s in soak]
            print(f'| {name} | {values[0]} | {max(values)} | {values[-1]} |')
    print('\nP95 dihitung terpisah per fase atau per jam. Rotasi log dapat menurunkan ukuran terukur. '
          'Beban ini tidak mengukur kapasitas maksimum atau konsumsi WhatsApp nyata.')


if __name__ == '__main__':
    report(read_events(sys.stdin))
