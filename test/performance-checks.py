"""Self-tests for the QA measurements. No Docker or live service required."""
from contextlib import redirect_stdout
from pathlib import Path
import io
import runpy
import unittest
from unittest.mock import patch


def load(name):
    return runpy.run_path(str(Path(__file__).with_name(name)))


runner = load('performance.py')
reporter = load('performance-report.py')


class Performance(unittest.TestCase):
    def test_nearest_rank(self):
        stats = runner['summary'](list(range(100, 0, -1)))
        self.assertEqual(stats, dict(n=100, p50_ms=50, p95_ms=95, max_ms=100))
        self.assertEqual(runner['summary']([9])['p95_ms'], 9)

    def test_limits(self):
        check = runner['Guard']
        with patch('shutil.disk_usage') as disk, patch.object(Path, 'read_text') as read:
            read.return_value = 'MemAvailable: 3145728 kB'
            disk.return_value.free = 10239 << 20
            with patch.dict(check.check.__globals__, host_cpu=lambda: (0, 0)):
                with self.assertRaisesRegex(RuntimeError, 'disk'):
                    check()
                disk.return_value.free = 11000 << 20
                read.return_value = 'MemAvailable: 2000000 kB'
                with self.assertRaisesRegex(RuntimeError, 'RAM'):
                    check()
                read.return_value = 'MemAvailable: 3145728 kB'
                with patch('time.monotonic', side_effect=[0, 0, 10, 20]):
                    guard = check()
                    guard.check()
                    with self.assertRaisesRegex(RuntimeError, 'CPU'):
                        guard.check()

    def test_skip_build_and_unfinished_lines(self):
        events = reporter['read_events'](['#1 BUILD', '{"event":"sample"}\n', '{"event":"pass"}'])
        self.assertEqual(events, [{'event': 'sample'}])

    def test_report_needs_all_hours_and_completion(self):
        def render(events):
            with redirect_stdout(io.StringIO()) as output:
                reporter['report'](events)
            return output.getvalue()

        sample = dict(event='sample', phase='soak', utc='QA', cpu_pct={}, memory_mib={'api': 40},
                      connections=1, queue=0, pg_bytes=10, log_bytes=4)
        values = dict(n=576, p50_ms=1, p95_ms=2, max_ms=3)
        block = dict(event='latency', phase='soak', clients=1, utc='QA', api=values, routes={'/': values})
        events = [sample] * 1440 + [block] * 24
        events += [dict(event='hour', completed=i, elapsed_s=i*3600, utc='QA') for i in range(1, 25)]
        self.assertIn('BELUM LENGKAP', render(events))
        events.append(dict(event='pass', mode='--soak', utc='QA'))
        self.assertIn('**PASS**', render(events))
        self.assertIn('BELUM LENGKAP', render(events[1:]))
        events.insert(0, dict(event='fail', utc='QA'))
        self.assertIn('**FAIL**', render(events))


if __name__ == '__main__':
    unittest.main()
