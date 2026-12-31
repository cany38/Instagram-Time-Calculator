# <img src="logo.png" width="48" height="48" align="center" alt=""> Instagram Time Calculator

I wanted to know how much time I'd spent on Instagram since I joined. Instagram's export lists when I did things like save a post or send a message. This app uses those timestamps to estimate how long I spent there.

## Download

<p>
  <a href="https://github.com/cany38/Instagram-Time-Calculator/releases/latest/download/Instagram-Time-Calculator.exe"><img src="docs/assets/download-windows.svg" alt="Download Instagram Time Calculator for Windows" height="44" /></a>
  <a href="https://github.com/cany38/Instagram-Time-Calculator/releases/latest/download/Instagram-Time-Calculator-Linux-x86_64"><img src="docs/assets/download-linux.svg" alt="Download Instagram Time Calculator for Linux" height="44" /></a>
</p>

Both downloads run on x64 computers with a recent browser. The app opens in its own window when it finds Edge, Chrome or Chromium. Otherwise it uses your default browser. The charts work offline. You don't need Python.

On Windows, double click `Instagram-Time-Calculator.exe`. Windows may show a SmartScreen warning because the file isn't signed.

On Linux, open the file's properties and allow it to run as a program. Then double click it. If you prefer the terminal, run these commands in the download folder.

```sh
chmod +x Instagram-Time-Calculator-Linux-x86_64
./Instagram-Time-Calculator-Linux-x86_64
```

To add the icon to your Linux applications menu, move the executable to the folder where you want to keep it. Run `./Instagram-Time-Calculator-Linux-x86_64 --install-shortcut` there. If you move the file later, run the command again from its new folder.

Choose **Load sample data** to try the charts before you request your own export. The app generates the sample on your computer.

![File picker and sample data option](sample_screenshots/homepage.png)

## Get your Instagram data

1. In Instagram, open **Accounts Center** and go to **Your information and permissions**.
2. Choose the option to export your information. Select your Instagram profile and save the export to your device.
3. Pick **JSON** and **All time**. Include activity, messages and login history. The app can't read HTML exports.
4. When Instagram has your ZIP ready, download it and drop it into the app without extracting it.

The activity log shows which files the app could read. Close it to see your results. You can save the tables with **Download Markdown**.

**Before you share a report**, clear **Include IPs and locations in report** to leave out your login addresses and locations. The box starts checked when the export contains IPs.

## What counts as a session?

Say you like a post at 09:00, save another at 09:04 and send a message at 09:09. That's nine minutes in one session. If your next action is at 09:25, the app starts a new session and leaves out the 16 minutes in between.

The cutoff is 10 minutes. A single action counts as one minute, and a session can last up to 24 hours. Staying logged in overnight doesn't count as a night of scrolling.

Instagram doesn't record every minute you spend watching videos. The estimate can miss quiet browsing or count time you spent away between two posts. Your phone's screen time will often differ.

For messages, the app uses the sender flag when available. Otherwise it tries the name in the ZIP filename, then the most frequent sender. That guess can be wrong. Incoming messages and story views can mark a day as active without adding minutes.

## Read the charts

The daily average includes days without activity. The date range starts with the earliest event the app found and ends with the latest. Dates use your computer's time zone.

![Estimated hours, active days and daily average](sample_screenshots/statiscits%20example.png)

The dotted line marks your monthly average. Use the zoom buttons or hold Alt while scrolling to change the scale.

![Monthly hours with an average line](sample_screenshots/monthly%20usage%20example.png)

The hourly chart adds up time spent at each hour of the day. Its filters count back from the last timed event in the export.

![Usage by hour of the day](sample_screenshots/hourly%20usage%20example.png)

A session that crosses New Year's Eve counts once in the year it started. Each year gets its share of the minutes.

![Sessions and hours by year](sample_screenshots/yearly%20detailed%20usage%20example.png)

## Devices and login locations

The app divides your estimated hours by each device's share of logins. If you rarely sign out on your phone, that can understate how much you use it. The same rule applies to login IPs.

The **Location** column shows the city and country recorded with each login, when available. The app lists places without a matching IP separately. The sample uses fictional login records and never contacts a location service.

If a location is missing, select **Look up** to send that IP to GeoJS. The result appears in the table and your next report. Clicking the IP itself opens it on IPinfo. Both actions need an internet connection. Your ZIP stays on your computer.

IP lookups can show your provider's network or a VPN exit point. They can't tell you exactly where a phone was when it logged in.

![Sample device and network breakdown](sample_screenshots/device%20and%20location%20example.png)

## Run from source

Open `index.html` in a recent browser. Keep the JavaScript, CSS, `logo.png` and `favicon.ico` files next to it.

To build both downloads on Linux or WSL, install Go 1.22 or later and LLVM (`llvm-rc` and `llvm-cvtres` for the Windows icon). Run `sh build.sh` from the repository root. The files go into `dist/`. The launcher copies the bundled app files into the local cache and opens the page without starting a server.

The browser tests use Python, Playwright and Chromium. Run `python -B tests/test_offline.py -v` from the repository root. After building on x64 Linux or WSL, run `sh tests/test_shortcut.sh` to test the menu entry in a temporary folder.

## 📄 License

MIT. See the LICENSE file for details. This software has no relation to Meta. Instagram is a trademark of Meta Platforms, Inc.
