"""Run against the source directory or the files unpacked by either launcher."""
import io
import json
import os
import unittest
import zipfile
from datetime import datetime
from pathlib import Path

from playwright.sync_api import sync_playwright


ROOT = Path(os.environ.get('INSTATIME_APP_DIR', Path(__file__).resolve().parents[1] / 'app'))
LIKES = 'your_instagram_activity/likes/liked_posts.json'
LOGIN = 'security_and_login_information/login_activity.json'
INBOX = 'your_instagram_activity/messages/inbox/demo/message_1.json'
START = int(datetime.fromisoformat('2024-12-31T23:55:00+01:00').timestamp())


def events(*offsets):
    return [{'timestamp': START + seconds} for seconds in offsets]


def export_zip(files):
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, 'w', zipfile.ZIP_DEFLATED) as z:
        for name, data in files.items():
            z.writestr(name, json.dumps(data))
    return {'name': 'demo.zip', 'mimeType': 'application/zip', 'buffer': buf.getvalue()}


def rows(report, label):
    cells = [[s.strip() for s in line.split('|')[1:-1]] for line in report.splitlines()]
    return [row[1:] for row in cells if row and row[0] == label]


class OfflineTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.engine = sync_playwright().start()
        cls.browser = cls.engine.chromium.launch()

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.engine.stop()

    def setUp(self):
        self.errors = []
        self.external = []
        ctx = self.browser.new_context(offline=True, timezone_id='Europe/Luxembourg')
        self.addCleanup(ctx.close)
        self.p = ctx.new_page()
        self.p.set_default_timeout(5000)
        self.p.on('pageerror', lambda e: self.errors.append(e.name))
        self.p.on('request', lambda r: self.external.append(r.resource_type) if r.url.startswith('http') else None)
        self.p.goto((ROOT / 'index.html').as_uri())

    def tearDown(self):
        self.assertFalse(self.errors)
        self.assertFalse(self.external)

    def load(self, files, ok=True):
        self.p.locator('#file-input').set_input_files(export_zip(files))
        self.p.wait_for_function('!isProcessingZip')
        self.p.keyboard.press('Escape')
        if ok:
            self.p.locator('#results-section').wait_for(state='visible')

    def report(self):
        with self.p.expect_download() as download:
            self.p.locator('#export-md-btn').click()
        return download.value.path().read_text('utf-8-sig')

    def test_local_new_year(self):
        self.load({LIKES: events(0, 600)})
        self.assertEqual(self.p.inner_text('#kpi-active-days'), '2 days (100.0%)')
        self.assertEqual(self.p.inner_text('#kpi-total-span-days'), '2 days')
        md = self.report()
        self.assertEqual(rows(md, '2024-12'), [['0.08']])
        self.assertEqual(rows(md, '2025-01'), [['0.08']])
        self.assertEqual(rows(md, '23:00')[0][0], '0.08')
        self.assertEqual(rows(md, '00:00')[0][0], '0.08')

    def test_hour_report_and_invalid_reload(self):
        self.load({LIKES: events(*range(600, 4201, 600))})
        md = self.report()
        self.assertEqual(rows(md, '2025-01'), [['1.00']])
        self.assertEqual(rows(md, '1')[0], ['2025-01', '1.00'])
        self.assertEqual(len(rows(md, 'Estimated Total Usage')), 1)
        self.load({LIKES: events(0, 0)}, ok=False)
        self.assertFalse(self.p.is_visible('#results-section'))
        self.assertFalse(self.p.is_visible('#export-md-btn'))
        self.assertTrue(self.p.inner_text('#file-status-text'))
        self.load({LIKES: events(0, 601)})
        self.assertEqual(self.p.inner_text('#kpi-sessions'), '2')

    def test_optional_ip_report(self):
        addresses = [f'192.0.2.{i}' for i in range(1, 21)]
        logins = [{'string_map_data': {'Time': {'timestamp': START+i*60},
                   'IP Address': {'value': ip}, 'User Agent': {'value': 'Android'}}}
                  for i, ip in enumerate(addresses)]
        self.load({LOGIN: {'account_history_login_history': logins}})
        self.assertIn('5.0%', self.p.inner_text('#location-table'))
        self.assertEqual(self.p.locator('#location-table a').count(), 20)
        self.assertIn(addresses[-1], self.report())
        self.p.locator('#include-ips').uncheck()
        self.assertNotIn('192.0.2.', self.report())
        self.load({LIKES: events(0, 300)})
        self.assertNotIn('192.0.2.', self.p.text_content('body'))
        self.assertFalse(self.p.is_visible('#device-location-section'))

    def test_locations_stay_with_their_login_addresses(self):
        logins = [
            {'string_map_data': {'Time': {'timestamp': START}, 'IP Address': {'value': '192.0.2.1'},
                                 'City': {'value': 'Bursa'}, 'Country': {'value': 'Türkiye'}}},
            {'label_values': [{'label': 'IP Address', 'value': '2001:db8::1'},
                              {'label': 'Location', 'value': 'Oslo, Norway'},
                              {'label': 'Time', 'timestamp_value': START + 60}]},
            {'string_map_data': {'Time': {'timestamp': START + 120}, 'IP Address': {'value': '192.0.2.1'},
                                 'Location': {'value': 'Izmir, Türkiye'}}},
            {'string_map_data': {'Time': {'timestamp': START + 180}, 'IP Address': {'value': '192.0.2.2'}}},
        ]
        self.load({LOGIN: {'account_history_login_history': logins},
                   'profile_activity.json': {'label_values': [{'dict': [{'label': 'Location', 'value': 'Dublin'}]}]}})
        table = self.p.locator('#location-table')
        self.assertTrue(self.p.locator('#networks').get_by_role('columnheader', name='Location').is_visible())
        first = table.locator('tr').filter(has_text='192.0.2.1').inner_text()
        self.assertIn('Bursa, Türkiye', first)
        self.assertIn('Izmir, Türkiye', first)
        self.assertIn('50.0%', first)
        self.assertIn('Oslo, Norway', table.locator('tr').filter(has_text='2001:db8::1').inner_text())
        self.assertIn('Dublin', self.p.inner_text('#profile-locations'))
        self.assertNotIn('Dublin', table.inner_text())
        self.assertEqual(table.get_by_role('button').count(), 1)
        self.assertIn('Oslo, Norway', self.report())
        self.p.locator('#include-ips').uncheck()
        self.assertNotIn('Oslo, Norway', self.report())

    def test_lookup_is_explicit_and_cleared_on_import(self):
        requests = []
        def respond(route):
            requests.append(route.request.url)
            if len(requests) == 1:
                route.abort()
            else:
                route.fulfill(json={'city': 'Lyon', 'country': 'France'}, headers={'Access-Control-Allow-Origin': '*'})
        self.p.route('https://get.geojs.io/**', respond)
        logins = [{'string_map_data': {'Time': {'timestamp': START + i * 60}, 'IP Address': {'value': ip}}}
                  for i, ip in enumerate(['192.0.2.1', '192.0.2.2'])]
        self.load({LOGIN: logins})
        table = self.p.locator('#location-table')
        self.assertEqual(requests, [])
        lookup = table.locator('tr').filter(has_text='192.0.2.2').get_by_role('button')
        self.assertTrue(lookup.is_visible())
        lookup.click()
        table.get_by_text('Retry', exact=True).click()
        table.get_by_text('Lyon, France', exact=True).wait_for()
        self.assertEqual(requests, ['https://get.geojs.io/v1/ip/geo/192.0.2.2.json'] * 2)
        self.assertEqual(self.external, ['fetch', 'fetch'])
        self.external.clear()
        self.assertIn('Lyon, France', self.report())
        self.load({LOGIN: logins})
        self.assertNotIn('Lyon', table.inner_text())
        self.assertNotIn('Lyon', self.report())

    def test_zip64_last_entry(self):
        buf = io.BytesIO()
        with zipfile.ZipFile(buf, 'w') as z:
            for i in range(65535):
                z.writestr(f'media/{i}.jpg', b'')
            z.writestr(LIKES, json.dumps(events(0, 600)))
        with self.p.expect_file_chooser() as dialog:
            self.p.locator('#browse-btn').click()
        dialog.value.set_files({'name': 'large.zip', 'mimeType': 'application/zip', 'buffer': buf.getvalue()})
        self.p.wait_for_function('!isProcessingZip', timeout=30000)
        self.p.locator('#terminal-close-btn-2').click()
        self.assertEqual(self.p.inner_text('#kpi-total-entries'), '2')
        self.assertEqual(self.p.inner_text('#kpi-sessions'), '1')

    def test_message_flags_and_rolling_cutoff(self):
        messages = [{'sender_name': 'Self' if mine else 'Other', 'is_me': mine,
                     'timestamp_ms': (START+offset)*1000} for mine, offset in
                    [(True, 3600), (True, 4200), (False, 6000), (False, 7000), (False, 8000)]]
        self.load({INBOX: {'messages': messages}, LIKES: events(3900+7*86400)})
        self.assertEqual(self.p.inner_text('#kpi-total-entries'), '3')
        self.p.get_by_role('button', name='7 days', exact=True).click()
        self.assertIn('6 min', self.p.inner_text('#hourly-chart-subtitle'))
        self.assertEqual(rows(self.report(), 'messages')[0], ['2', '66.7%'])

    def test_header_and_tab_icons_load_offline(self):
        logo = self.p.locator('header img')
        self.assertTrue(logo.is_visible())
        self.assertTrue(logo.evaluate('img => img.naturalWidth >= img.width && img.naturalWidth === img.naturalHeight'))
        self.assertTrue(self.p.evaluate('''async () => {
            const icon = document.querySelector('link[rel~="icon"]');
            if (!icon || !icon.href.startsWith('file:')) return false;
            const image = new Image();
            image.src = icon.href;
            await image.decode();
            return image.naturalWidth >= 16 && image.naturalHeight === image.naturalWidth;
        }'''))

    def test_demo_offline_and_mobile(self):
        self.assertFalse(self.p.is_visible('#export-md-btn'))
        self.p.locator('#sample-btn').click()
        self.p.locator('#monthlyChart svg').wait_for(timeout=20000)
        self.assertEqual(self.p.inner_text('#kpi-total-entries'), '323,780')
        self.assertTrue(self.p.is_visible('#hourlyChart svg'))
        self.assertTrue(self.p.is_visible('#deviceChart'))
        self.assertIn('Istanbul, Türkiye', self.p.inner_text('#location-table'))
        self.assertIn('Istanbul, Türkiye', self.report())
        self.assertEqual(self.p.locator('#location-table button, #location-table a').count(), 0)
        for w in [320, 360, 768, 1280, 1440]:
            self.p.set_viewport_size({'width': w, 'height': 850})
            self.assertLessEqual(self.p.evaluate('document.documentElement.scrollWidth'), w)


if __name__ == '__main__':
    unittest.main()
