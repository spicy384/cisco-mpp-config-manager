# PBX MPP Config Manager

[![Latest release](https://img.shields.io/github/v/tag/spicy384/cisco-mpp-config-manager?label=version&sort=semver)](https://github.com/spicy384/cisco-mpp-config-manager/tags)
[![Image build](https://github.com/spicy384/cisco-mpp-config-manager/actions/workflows/docker-image.yml/badge.svg)](https://github.com/spicy384/cisco-mpp-config-manager/actions/workflows/docker-image.yml)
[![Container image](https://img.shields.io/badge/ghcr.io-spicy384%2Fcisco--mpp--config--manager-blue)](https://github.com/spicy384/cisco-mpp-config-manager/pkgs/container/cisco-mpp-config-manager)

Small web app to connect to FreePBX over SFTP, list Cisco MPP `.xml` config files, view and
edit fields, and upload saved or new configs. Runs as a container on a management server.

![The Configuration page: the connected PBX, its phones with registration state, and one open in the Quick editor](docs/screenshots/configuration.png)

## Screenshots

All taken against a mock PBX with made-up phones (`npm run screenshots` regenerates them);
nothing here is a real system.

| | |
|---|---|
| **Quick editor**: line keys, speed dials and BLFs by picking a key, and the common settings as plain fields. The Advanced tab has the whole tag table.<br>![The editor with the Quick tab](docs/screenshots/editor.png) | **Bulk edit**: one tag across the selected phones, previewed file by file before anything is written.<br>![Bulk edit preview](docs/screenshots/bulk-edit.png) |
| **Phones**: every phone on the PBX with its registration, address, model and last change.<br>![Phones report](docs/screenshots/phones.png) | **Drift report**: which phones differ from the one you trust, tag by tag.<br>![Drift report](docs/screenshots/drift.png) |
| **Change log**: every write the app made, per PBX, with one-click restore.<br>![Change log](docs/screenshots/change-log.png) | **PBX servers**: saved connections with the SIP server, resync and status commands and default phone model.<br>![PBX servers settings](docs/screenshots/servers.png) |

**Logs**: what the PBX and the phone itself logged about one phone, read on demand.

![A phone's logs](docs/screenshots/logs.png)

**Version and updates** under Settings: the running build, and whether a newer image is published.

![Version and updates panel](docs/screenshots/version.png)

Dark theme:

![The Configuration page in the dark theme](docs/screenshots/configuration-dark.png)

## Finding your way around
The app has three pages, reached from the links in the header. Each has its own address
(`#configuration`, `#reporting`, `#settings`), so Back, reload and bookmarks work.

| Page | What is on it |
|---|---|
| **Configuration** | Edit phone, Bulk edit, Add phones - with the phone list beside each |
| **Reporting** | Phones, Find in configs, Drift, Change log, Audit log (administrators) |
| **Settings** | PBX servers, SSH key, Users (administrators), Your account, App (administrators) |

Each page shows one of those views at a time, picked from the row of tabs under the
connection bar; a view has its own address too (`#reporting/drift`, `#settings/account`).
On Configuration the phone list stays on the left whichever view is showing, since it is
where you open a phone and where you select the phones a bulk edit or a report works on.

The bar under the header is on every page. It shows which PBX you are working on, or a
saved-server list and password box to connect with, and the latest status message.

### Several PBXs at once
More than one PBX can be connected at the same time, and each person works on one of
them. Connecting from Settings adds a PBX without dropping the others; the bar then offers
a switcher, and while not on any PBX it offers **Join** buttons for the ones already
connected. Joining needs no password, exactly as sharing the single connection did before:
the connection belongs to everyone signed in, and roles decide who may change things.

**Disconnect** closes that PBX's connection for everyone on it; they are told who did it.
Deleting a server profile closes its connection too. Bulk jobs run one at a time per PBX,
not one in total, so work on one PBX never waits for another.

## Features
**Accounts**
- Sign-in with per-user accounts, optional TOTP two-factor and single-use recovery codes
- Administrator, user and read-only viewer roles; every write is attributed to the user who made it
- An audit log of sign-ins, failed attempts, account changes and connections, for administrators
- Can run behind an authentication reverse proxy instead (Authelia, Authentik, oauth2-proxy)
- Optional SSH key sign-in to the PBX, so nobody types its password and dropped connections
  come back by themselves
- SSH host keys are remembered on first connection and checked every time after, so the
  PBX password is never sent to a host that is not the one you connected to before

**Editing**
- Quick editor for everyday changes - set a line, speed dial, BLF or wallpaper without
  knowing a single tag name - with the full tag editor still there as **Advanced**
- Save multiple PBX server profiles (host/port/user/remote dir) and connect using only a password
- File list led by `Station_Display_Name`, since config file names are MAC addresses
- Open and edit XML as tag/value/attribute rows, with a sticky header for large configs
- Soft-delete rows with one-click Undo, duplicate rows, reset to the last loaded state
- Show only important fields, or hide empty ones; search across tag, value and attributes
- `Ctrl`/`Cmd`+`S` to save; Save buttons at the top and bottom of the editor
- Unsaved edits are never dropped silently: opening another phone, cloning, disconnecting,
  signing out or closing the tab asks first
- Every result is shown as a notification pinned to the window, so it is visible wherever
  you are on the page; errors stay until dismissed
- A dropped PBX connection is noticed and reported as such - keepalives catch a dead session
  within about 45 seconds - and the connection bar asks for the password again, with the open phone and
  any unsaved edits intact, so reconnecting carries on where you left off
- A save is refused if the file changed on the PBX since it was opened, naming the last
  writer, so two people editing the same phone cannot silently overwrite each other
- Create new config files from a template and upload them, or **clone** an existing phone:
  give it a MAC and an extension and everything else is copied
- Add many phones at once from a pasted or uploaded list, checked before anything is written
- **Replace** a phone whose hardware was swapped (new MAC, same config and history) or
  **delete** one that was retired; both can be undone from the change log

**Bulk changes and history**
- Compare every phone with a baseline and list the settings that have drifted
- Find every phone whose config has a given tag or value - which phones still point at the old
  proxy, which have a BLF to extension 1001 - then select the results for a bulk edit
- Bulk edit one tag across many config files at once, preview-first, with live progress
- Per-server change log of every write, showing field-level before and after, kept between
  connections and exportable to CSV
- Every write keeps a copy of the file first: restore any earlier version from the editor's
  **History** or straight from the change log, or roll back a whole bulk batch at once
- Tell a phone to fetch its new configuration - one phone with **Resync phone**, or every
  phone a bulk edit changed with a checkbox - using the SSH connection already open
- See which phones are actually registered: a status dot and address next to every phone in
  the list, read from the PBX and refreshed every minute

**Troubleshooting**
- **Web interface** opens a phone's own web page, at the address it registered from
- **Logs** shows what Asterisk logged about a phone - warnings, errors, registrations
  coming and going - and, once phones send syslog to the PBX, what the phone itself logged

## Quick editor
The editor has two tabs. **Quick** covers the changes you make most often without needing to
know tag names or value syntax. **Advanced** is the original tag/value/attribute table,
unchanged, for anything Quick does not cover. Phones open on Quick unless you choose
Advanced under **Settings > Your account > Editor**; the choice is kept with your account.

Everything Quick writes can be applied to **the open phone** or to **the phones selected in the
phone list**. Bulk changes go through the same preview-then-confirm flow as
[Bulk Edit](#bulk-edit), so you always see a per-phone diff before anything is written.

### Lines and buttons
The keys are laid out as they are on the phone: the first half down the left of the screen,
the rest down the right (1-5 and 6-10 on an 8841). Pick a key and choose what it does. For example, setting button 6 to
**BLF + speed dial + call pickup** for extension `1001` named `IT Helpdesk` writes:

```xml
<Extension_6_>Disabled</Extension_6_>
<Extended_Function_6_>fnc=blf+sd+cp;sub=1001@srv1.pbx.example.com:5060;nme=IT Helpdesk</Extended_Function_6_>
```

| Type | What it writes |
|---|---|
| **Line** | `Extension_N_`, `User_ID_N_`, `Display_Name_N_`, `Password_N_`, `Short_Name_N_` |
| **Speed dial** | `fnc=sd;ext=<ext>@<server>;nme=<name>` |
| **BLF** | `fnc=blf;sub=<ext>@<server>;nme=<name>` |
| **BLF + speed dial + call pickup** | `fnc=blf+sd+cp;sub=<ext>@<server>;nme=<name>` |
| **Custom** | Your own `fnc=` string, with the surrounding tags handled for you |
| **Unused** | Clears the key |

Setting a **Line** asks for the extension, display name, SIP password and short name, and
writes all five tags with the right attributes. Assigning any other function sets
`Extension_N_` to `Disabled`, because a key cannot both register a line and carry an
extended function.

The `@server` part comes from **SIP Server for speed dial / BLF** on the saved PBX profile.
Without it, Quick refuses to build a speed dial or BLF rather than writing a broken target.

Only syntax confirmed against real configuration is offered as a named type. Anything else -
park, DND, ACD and so on - goes through **Custom**, where you supply the `fnc=` string and the
app still handles `Extension_N_` and the tag plumbing.

Each key shows what it is currently set to, read back out of the config, and the form is
pre-filled from it. Before you apply, the editor shows exactly which tags and values it will
write.

### Phone model
The screen shows as many line keys as the phone has. Pick the model along the top of it;
the choice is remembered for that phone (a clone inherits it), and a PBX server profile can
set a default for phones without one. Expansion-module keys follow in a block under the
screen, as do keys beyond the model's count that already have something configured, so
nothing in the config is ever hidden.

| Model | Line keys | Expansion modules |
|---|---|---|
| 6821 | 2 | - |
| 6841, 6851, 6861 | 4 | 6851: one 14-key module |
| 6871 | 6 | one 14-key module |
| 7811 | 1 | - |
| 7821 | 2 | - |
| 7841 | 4 | - |
| 7861 | 16 | - |
| 8811, 8841, 8845 | 10 | - |
| 8851 | 10 | up to two 28-key modules |
| 8861, 8865 | 10 | up to three 28-key modules |
| Custom | whatever you enter | - |

These are the keys the MPP firmware exposes, which is what the config addresses, not the
physical button count. The 8841 figure is confirmed on hardware; the rest are from Cisco's
documentation and marked *unverified* in the list. If one is wrong for your phones, use
**Custom** and tell us the right number.

### Settings
| Setting | Tags written |
|---|---|
| Station display name | `Station_Display_Name` |
| Voicemail number | `Voice_Mail_Number` |
| Time zone | `Time_Zone` |
| NTP server | `Primary_NTP_Server` |
| Syslog server | `Syslog_Server` (see [Phone logs](#phone-logs)) |
| Firmware upgrade rule | `Upgrade_Enable` = `Yes` and `Upgrade_Rule` |
| Admin password | `Admin_Passwd` (`ua="rw"`) |
| Wallpaper | `Phone_Background` = `Download Picture` and `Picture_Download_URL` |

> For the open phone, a Quick change updates the config as soon as you make it, and the
> bar at the foot of the editor says *Unsaved changes* until you press **Save to PBX**. That
> keeps one save path, so the change log, History and **Discard changes** behave exactly as
> they do for a manual edit.
> For the selected phones, each field has **Preview on selected phones**, which goes
> through Bulk Edit's preview-then-confirm flow.

### Rolling out firmware
The **Firmware upgrade rule** setting turns a firmware push into an ordinary bulk change:

1. Put the firmware load where the phones can fetch it, and select the phones to upgrade in
   the phone list. Loads are per model family (88xx, 78xx, 68xx), so do one family at
   a time.
2. On the Quick tab choose **the selected phones**, enter the load's URL under *Firmware
   upgrade rule* and press **Preview on selected phones**.
3. Review the preview, check **Resync changed phones after applying**, and **Apply to PBX**.

Each phone fetches its config on the resync, sees the new rule and upgrades; the
registration dots show it drop off and come back. Anything Cisco's rule syntax allows can
be entered, including a condition such as
`( $SWVER ne 11.3.7 )? http://pbx/firmware/sip88xx.11-3-7MPP0001-272.loads`. As with any
bulk change, **Roll back this batch** puts the previous rule back.

## Bulk Edit
Change a single setting across all (or selected) phone configs without opening each file.

1. Select the phones in the **Phones** list. `Select shown` selects everything matching the
   current search box, so you can filter first (e.g. by station name) and then select.
2. Under **Configuration > Bulk edit** enter the **Tag** (e.g. `Proxy_1_`) and choose **What to do**:
   - **Set** - update the tag, or add it if the file does not have it yet.
   - **Update only where the tag exists** - never creates the tag; files without it are skipped.
   - **Delete the tag** - removes the tag entirely.
3. Leave **Attributes** blank to keep each file's existing attributes (e.g. `ua="na"`).
   Supply JSON such as `{"ua":"rw"}` only if you want to overwrite them.
4. Click **Preview changes**. Nothing is written yet - you get a per-file table showing the
   current value and what it would become.
5. Click **Apply to PBX** to write. You will be asked to confirm first.

While a preview or apply is running, a progress bar shows `Applying to 3 of 47: spa003.xml`
so you can see it working file by file. The buttons stay disabled until the run finishes.
Only one bulk run can be in flight at a time, because the app holds a single SFTP connection.

Safety behavior:
- Nothing is written until you preview and then explicitly confirm.
- Editing the tag/value/mode or changing the file selection clears the preview, so
  **Apply** can never run against a stale preview.
- Files already holding the target value are reported as "No change needed" and are
  **not** rewritten, so untouched files keep their existing formatting.
- One unreadable or unwritable file does not abort the batch; it is reported as an error
  and the remaining files still process.

## Cloning a phone
The quickest way to provision a phone like one you already have. Open the phone to copy,
press **Clone**, and fill in:

- the new phone's MAC address (any notation; it becomes `spa<mac>.xml`) or a file name,
- its line 1 extension,
- optionally a line 1 display name, SIP password and station display name.

Every other setting is copied. Blank fields keep the source's value, including the SIP
password, so give the new phone its own. The short name on line 1 follows the new extension
or display name if it mirrored the old one. Keys that point at the source phone itself (a BLF
to its own extension, say) are copied as they are; adjust those in the Quick editor if needed.
The new file is logged as *Created ... cloned from ...* and opened in the editor.

## Adding phones from a list
**Configuration > Add phones** creates many phones at once. Paste the list from a
spreadsheet or load a CSV file:

```
mac,extension,name,password,station
00:11:22:33:44:55,1001,Front Desk,s3cret-1,Front Desk - 1001
00:11:22:33:44:56,1002,Kitchen,s3cret-2,Kitchen - 1002
```

- Only MAC and extension are required. With a header row the columns may come in any
  order; without one the order is as above. Commas, tabs and semicolons all work, and a
  MAC may be written in any notation.
- Every phone is a copy of the source - the open phone, any phone on the PBX, or a saved
  template - with line 1 pointed at its own extension, exactly as **Clone** does. A phone
  source also passes on its phone model.
- **Check list** reads the list and changes nothing. It reports lines that cannot be
  created (not a MAC, no extension, a file that already exists, the same phone twice) and
  warns about things worth a look (an extension already in use, no SIP password given).
- **Create phones** then writes only the lines that passed, as one job with progress, and
  logs each as a created file. A list can hold up to 500 phones.

Passwords in the list are sent to the app to be written into the configs; they are not
kept anywhere else and never appear in the results or the change log.

## Drift report
**Reporting > Drift** compares phones against one you trust - the open phone, or any phone
picked from the list - and shows every setting where they differ, side by side with the
baseline's value. Nothing is written.

- *Compare these tags* narrows the comparison (`Proxy_*, Time_Zone`); blank compares
  everything.
- *Ignore these tags* starts with the ones that are meant to differ per phone - station
  name, extensions, user IDs, passwords, display names and the programmable keys. Edit the
  list to suit; clear it to ignore nothing.
- Check every phone on the PBX, or only the ones selected in the phone list.
- **Select differing phones** selects the results, ready for a bulk edit to bring them back
  in line.

A tag present on one side and missing on the other counts as a difference, as does a
different `ua` attribute. Password values show as `(hidden)`.

## Replacing and retiring a phone
- **Replace** is for a phone that was swapped for a new unit. Open the phone, press
  **Replace**, and enter the new unit's MAC. The config file is renamed on the PBX, so the
  new phone picks up exactly the same settings; its version history and phone model follow
  it. Nothing about the config itself changes.
- **Delete** removes a phone's config file from the PBX, so the phone is no longer
  provisioned.

Neither is final. The removed file is kept as a version first, and **Restore** on its row
in the Change Log recreates it exactly as it was. As with every write, the action is
refused if that copy cannot be stored.

## Phones
**Reporting > Phones** lists every phone on the connected PBX with its
name, MAC address, line 1 extension, model, registration status, the address it registered from
and its round-trip time, config size, and when it was last changed through this app. It shows
15 phones at a time and scrolls for the rest, or **Show all** expands it. It can be filtered
and exported as CSV. **Configure** opens the phone in the editor, and **Web interface**
opens the phone's own web page (see [below](#the-phones-web-interface)).

## Find in configs
**Reporting > Find in configs** searches every phone config on the PBX for a tag, a value, or both, and
lists each match with the phone it belongs to. Nothing is written and nothing is logged.

- The tag matches by name, ignoring case; `*` matches anything, so `Extended_Function_*`
  finds every programmable key.
- The value can be matched as *contains* (ignoring case), *exactly*, or as a regular
  expression.
- **Select matching phones** selects the results in the phone list, ready for a bulk edit, and
  fills in the tag if you searched for one.

Password values show as `(hidden)` in the results, as in the change log, though a phone can
still be found by searching for one.

## Quick Start
For a server deployment see [Running in Docker](#running-in-docker). To run it directly:

1. Install dependencies:
   ```powershell
   npm install
   ```
2. Start the app:
   ```powershell
   npm start
   ```
3. Open [http://localhost:3000](http://localhost:3000).
4. Create the first administrator when prompted, and enroll two-factor if you want it. See
   [Accounts and two-factor authentication](#accounts-and-two-factor-authentication).
5. Add a PBX server profile, enter its password, and connect.

## Change Log
Every write the app makes to a phone config is recorded: bulk edits, single-file saves, and
new file creation. Previews are **not** logged, because they change nothing.

Editor saves are diffed against the file's previous contents, so the log names the exact
fields that moved rather than just "the file was saved":

| User | Action | Phone | File | Tag | Before | After |
|---|---|---|---|---|---|---|
| alice | Changed field | Front Desk - 7001 | `spa001.xml` | `Voice_Mail_Number` | `*97` | `*555` |
| alice | Added field | Front Desk - 7001 | `spa001.xml` | `Time_Zone` | (not set) | `GMT+10:00` |
| bob | Removed field | Kitchen - 7002 | `spa002.xml` | `Admin_Passwd` | `(hidden)` | (removed) |

The **User** column is the signed-in account that made the change. Entries written before
authentication was added show `-`.

**Passwords are never recorded.** Any tag whose name contains `passwd`, `password`,
`passphrase` or `secret` is logged as changed with its value replaced by `(hidden)`, so the
log still tells you a SIP or admin password was altered, by whom and when, without storing
it. Clearing one stays visibly empty, so "set" and "cleared" remain distinguishable.

The **Phone** column is the file's `Station_Display_Name`, since config file names are MAC
addresses. It records the name as it was *before* the change, so a row that renames a phone
still identifies it by the name you knew it as. The same column appears in the bulk-edit
preview, so you can see which phones you are about to touch before writing. Files that have
no station name, or that could not be read, show `-` rather than a guess.

A save that changes nothing records a single "No field changes" row. Saves touching more
than 25 fields (loading a template, for example) list the first 25 and then a
`+N more fields changed` row, so one save cannot flood the history. Creating a file is
recorded as a summary, since there is no previous version to compare against.

- History is kept **per PBX server** and survives disconnects and app restarts.
- Servers connected via a saved profile are tracked by profile, so the history follows the
  server even if its host address changes. Direct connections are tracked by host + directory.
- Use the **PBX Server** dropdown to view the history of any server you have written to,
  including ones you are not currently connected to.
- **Filter** searches file name, tag, and values. **Export CSV** exports the current filter.
- **Clear log** permanently deletes that server's history after a confirmation.
- Each server keeps its most recent 2000 entries; older ones roll off.
- Stored in `data/change-log.json`.

## Version history and rollback
Before the app overwrites a config file - an editor save, a bulk apply, a Quick action -
it stores the file exactly as it was. That makes every change undoable:

- **History** in the editor lists the kept versions of the open file (when, why it was
  kept, by whom, phone name, size) with **Compare** and **Restore** on each. Compare shows,
  field by field, how that version differs from the file on the PBX now and changes nothing;
  viewers can use it too.
- **Restore** in the change log puts the file back as it was *before that row's change*.
- **Roll back this batch** appears after a bulk apply and restores every file the batch
  changed, with the same progress bar as the apply. Its **Resync rolled-back phones**
  checkbox, unchecked every time, tells each restored phone to fetch its config afterward.

Restore always shows what will change - the field-level differences between the version
and the file as it is on the PBX right now - before writing anything, and it stores the
current file first, so a restore can itself be undone. If a copy cannot be stored (disk
full, bad permissions) the write is refused rather than made without a way back.

Versions are kept per PBX under `snapshots/` in the data directory, **20 per file** by
default (`SNAPSHOT_KEEP` changes this); the oldest is dropped when a new one is kept. A
version is only ever restored to the server it came from. Files created from scratch have
no earlier version, and nothing is kept for writes made outside this app.

## Resyncing phones
Writing a config file does not change anything on the phone until it next fetches its
configuration. The app can tell it to, by running on the PBX over the SSH connection it
already holds:

```
asterisk -rx "pjsip send notify cisco-check-cfg endpoint {ext}"
```

`{ext}` is the phone's line 1 extension (`User_ID_1_`), which is what Asterisk knows
the phone as. Cisco MPP phones act on the resulting SIP NOTIFY when **Resync From SIP**
is enabled in their provisioning settings (`Resync_From_SIP` = `Yes`, as in the example
template). A phone restarts only if the change it fetched requires it.

Resync is always a separate, deliberate step:

- **Resync phone** in the editor, next to Save, resyncs the open phone. Save never
  resyncs by itself, so you can make several changes and push them once.
- **Resync changed phones after applying** in Bulk Edit resyncs every phone the batch
  actually changed, as a second stage with its own progress. Uncheck it and nothing is sent.
  **Roll back this batch** has the same checkbox, also unchecked by default.
- A phone with no line 1 extension is skipped and says so. Every resync, sent, skipped or
  failed, is a row in the change log.

### Which phones are online
While connected, the file list shows a dot next to every phone that has a line 1 extension:
green when the PBX has it registered and answering, amber when it is registered but not
responding to qualify, gray when the PBX has no registration for it. Hover for the address it
registered from and the round-trip time; the badge at the top of the phone list gives the count. The
list is refreshed when it loads, every minute while the page is visible, and on **Refresh**.

It is read from the PBX with the profile's *Registration status command*, by default:

```
asterisk -rx "pjsip show contacts"
```

For a chan_sip PBX set it to `asterisk -rx "sip show peers"`; both formats are understood.
If the PBX returns something else the badge says *Status unavailable* and hovering it shows
what the PBX printed.

### If resync does not work
Use **Test resync** under **Settings > PBX servers** while connected: it runs the command for an
extension you type and shows exactly what the PBX printed. The usual causes:

- **The SSH user cannot run `asterisk`.** Connecting as `root` works out of the box.
  For another user, add it to the `asterisk` group, or set the profile's resync command to
  `sudo asterisk -rx "pjsip send notify cisco-check-cfg endpoint {ext}"` with a matching
  `sudoers` line such as `pbxmgr ALL=(root) NOPASSWD: /usr/sbin/asterisk -rx *`.
- **`Unable to retrieve endpoint`.** The extension is not a PJSIP endpoint. On a chan_sip
  PBX use `asterisk -rx "sip notify cisco-check-cfg {ext}"` instead.
- **`No such command`.** The `cisco-check-cfg` NOTIFY type is missing from
  `pjsip_notify.conf` (or `sip_notify.conf`). FreePBX ships it; a bare Asterisk may not.

The command is saved per PBX server profile and must contain `{ext}`; leave it blank for
the default. The extension is checked before it is inserted - only letters, digits, `_`,
`.` and `-` are accepted - so a config file cannot smuggle shell syntax into the command.

## Looking into a phone
### The phone's web interface
**Web interface**, in the editor's heading and on each row of **Reporting > Phones**,
opens the phone's own web page in a new tab. The address is the one the phone registered
from, with the port and protocol its config sets (`Web_Server_Port`, `Enable_Protocol`),
and goes straight to the admin pages unless the config switches them off.

- The link opens from **your browser**, so your computer has to be able to reach the
  phone's network. The app's server is not involved.
- A phone that is not registered has no known address, so it has no link. Nor has one whose
  config sets `Enable_Web_Server` to `No`.
- For phones behind NAT the PBX sees the router's address, not the phone's, and the link
  will not reach the phone.
- A phone serving HTTPS uses its own certificate, which the browser will ask you to accept.

### Logs
**Logs**, in the editor's heading, reads what was logged about the open phone, when you
ask. It shows three things:

| Part | Where it comes from |
|---|---|
| **PBX log** | Asterisk's log on the PBX, by default `/var/log/asterisk/full`, searched for the phone's extension and the address it registered from |
| **Phone log** | What the phone itself sent the PBX by syslog, by default `/var/log/phones.log`, searched for the phone's address and MAC. Needs the one-time setup under [Phone logs](#phone-logs) |
| **What the PBX knows about this endpoint** | The output of `asterisk -rx "pjsip show endpoint <ext>"` |

Only **warnings, errors and registration changes** are shown; check *Show every line, not
only problems* for the routine lines too. The newest are at the top. Each search covers the
last 50,000 lines of the file and shows the newest 300 matches, so it reaches back hours or
days depending on how busy the PBX is, and not into rotated files.

The paths and the endpoint command are saved per PBX server under **Settings > PBX servers
> Logs on the PBX**; leave them blank for the defaults. On a chan_sip PBX set the endpoint
command to `asterisk -rx "sip show peer {ext}"`. The account the app signs in to the PBX
with has to be able to read the files, which `root` can.

Logs are for administrators and users, not viewers, since a PBX log mentions other
extensions and callers. Each look is recorded in the [audit log](#audit-log). A path may
hold only letters, digits, `.`, `_`, `-` and `/`, and the search terms are checked
the same way as a resync extension, so nothing from a config file or the PBX's output can
reach the shell.

### Phone logs
A phone logs to the PBX only when it is told where to send its log and the PBX is told to
keep what arrives. This is set up once per PBX.

**1. Have the PBX keep what phones send.** As `root` on the PBX, create
`/etc/rsyslog.d/30-phones.conf`:

```
module(load="imudp")
template(name="PhoneLine" type="string"
         string="%timegenerated:::date-rfc3339% %fromhost-ip% %syslogseverity-text% %syslogtag%%msg%\n")
ruleset(name="phones") {
    action(type="omfile" file="/var/log/phones.log" template="PhoneLine")
}
input(type="imudp" port="514" ruleset="phones")
```

then `systemctl restart rsyslog`. Leave the first line out if `/etc/rsyslog.conf` already
loads `imudp`. Each line then starts with the time the PBX received it, the address it
came from and its severity, which is what the app reads; a file in another format is still
shown, with the severity guessed from the words in each line.

**2. Let the phones through the firewall.** Allow UDP port 514 from the phones' network.
With the FreePBX firewall that is a custom service under **Connectivity > Firewall >
Services**, unless the phones' network is already trusted.

**3. Keep the file from growing forever.** Create `/etc/logrotate.d/phones`:

```
/var/log/phones.log {
    weekly
    rotate 4
    compress
    missingok
    notifempty
    postrotate
        /usr/bin/systemctl kill -s HUP rsyslog.service >/dev/null 2>&1 || true
    endscript
}
```

**4. Point the phones at the PBX.** On the Quick tab choose **the selected phones**, enter
the PBX's address under *Syslog server* and press **Preview on selected phones**; apply it
with **Resync changed phones after applying** checked. That writes `Syslog_Server`.

A phone then reports its resyncs, upgrades and significant events. For more detail, set
`Debug_Server` to the same address and raise `Debug_Level` on the Advanced tab or with a
bulk edit; the levels differ between firmware versions, so check the phone's own web page
for the choices. If the firmware has a *Syslog Identifier* setting, set it to the MAC
address: the app then finds a phone's lines by MAC as well as by address.

Lines are matched to a phone by the address they came from, which is the address the phone
registered from. Phones that share one address, behind the same NAT router, cannot be told
apart that way, and need the MAC in their messages.

## Running in Docker

The image is published at `ghcr.io/spicy384/cisco-mpp-config-manager`, so a server needs
Docker and one file. There is nothing to clone or build:

```bash
mkdir -p ~/pbx-manager && cd ~/pbx-manager
curl -fsSLO https://raw.githubusercontent.com/spicy384/cisco-mpp-config-manager/main/docker-compose.yml
docker compose up -d
```

Then browse to <http://localhost:3000> **on the management server itself**.

That compose file is the simple case: plain HTTP on loopback, reached on the server or
through an SSH tunnel. [`deploy/`](deploy) has ready-made alternatives, each fetched the
same way (its README has the exact commands):

| Setup | Use when | HTTPS handled by |
|---|---|---|
| `docker-compose.yml` (here) | You reach it on the server, or over an SSH tunnel | Nothing - plain HTTP on loopback |
| [`deploy/caddy/`](deploy/caddy) | You want HTTPS on this host with nothing else in front | Caddy: self-signed, Let's Encrypt, or your own certificate |
| [`deploy/external-proxy/`](deploy/external-proxy) | Your proxy runs on **another host** | The proxy for browsers, the app's own certificate for the hop to it |

### Read this before exposing it
The app requires a sign-in with optional two-factor (see
[Accounts and two-factor authentication](#accounts-and-two-factor-authentication)), but it
still speaks plain HTTP. Over anything other than loopback that means passwords and session
cookies cross the network in the clear, so put TLS in front before exposing it.

`docker-compose.yml` therefore publishes to **loopback only** (`127.0.0.1:3000:3000`).
To reach it from another machine, pick one:

- **Reverse proxy with authentication** (recommended) - put Caddy/nginx/Traefik in front and
  require a login there. Keep the container on loopback or an internal Docker network.
- **SSH tunnel** - leave it on loopback and run
  `ssh -L 3000:127.0.0.1:3000 you@management-server` from your workstation.
- **Trusted LAN only** - change the mapping to `<lan-ip>:3000:3000` and restrict with a
  firewall rule. Least safe; do this knowingly.

Run **one instance only**. The SFTP connection and in-flight bulk jobs are held in memory,
so a second replica would not share them.

### Persistent data
Saved servers, templates, kept file versions and the change log live on the `pbx-data`
volume, mounted at `/data`. They survive `docker compose down` and image rebuilds. To
back them up:

```bash
docker run --rm -v pbx-data:/data -v "$PWD:/backup" alpine tar czf /backup/pbx-data.tgz -C /data .
```

### The default template
The built-in "Default Template" is read from the first of these that exists:

1. `DEFAULT_TEMPLATE_PATH` environment variable
2. `default-template.xml` inside the data directory (i.e. `/data/default-template.xml`)
3. `examples/default-template.xml`, the placeholder shipped with the app

So a fresh install always has a working template, but it is a **placeholder** - see
[Example template](#example-template) below. Supply your own with:

```bash
docker cp your-template.xml pbx-manager:/data/default-template.xml
docker compose restart
```

The container logs which template it resolved at startup, so check `docker compose logs` if
"Default Template" looks wrong.

### Environment variables
| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port the app listens on |
| `PASSKEY_RP_ID`, `PASSKEY_ORIGIN` | from the request | Domain and origin passkeys are bound to, when a proxy hides the real ones |
| `DATA_DIR` | `./data` (`/data` in the image) | Where the JSON stores are written |
| `DEFAULT_TEMPLATE_PATH` | unset | Explicit path to the default template XML |
| `TZ` | `UTC` | Affects timestamps shown in the change log |
| `COOKIE_SECURE` | `false`; `true` when the app serves HTTPS itself | Set `true` when HTTPS terminates in front (a reverse proxy counts) so the session cookie is marked Secure |
| `TLS_ENABLED` | `false` | Serve HTTPS using a self-signed certificate generated into `DATA_DIR/tls` |
| `TLS_HOSTS` | unset | Extra names/IPs for the generated certificate's SANs, comma separated |
| `TLS_CERT` / `TLS_KEY` | unset | Paths to your own certificate and key; take precedence over `TLS_ENABLED` |
| `TRUST_PROXY_AUTH` | `false` | Accept a reverse proxy's authentication header (see above) |
| `SNAPSHOT_KEEP` | `20` | Versions kept per config file for restore and rollback |
| `AUDIT_KEEP` | `5000` | Entries kept in the audit log |
| `SSH_KEY_FILE` | unset | Path to your own SSH private key, instead of one the app creates |
| `UPDATE_CHECK` | `true` | `false` switches off the daily look at the registry for a newer image and locks the Settings checkbox |
| `UPDATE_IMAGE` | `ghcr.io/spicy384/cisco-mpp-config-manager` | The image whose tags the update check compares against, if you publish under another name |
| `TRUST_PROXY` | `loopback` | Whose `X-Forwarded-For` to believe (so what the client address is for the sign-in throttle and the audit log): your proxy's address or a CIDR, a hop count, `uniquelocal` for any private network, or `false`. Unset, only a proxy on the same host is believed |
| `PROXY_USER_HEADER` | `remote-user` | Which header carries the username in that mode |

### Updating

```bash
docker compose pull && docker compose up -d
```

The volume is untouched, so your servers, accounts and change log carry over. The compose
file itself rarely changes; when a release note says it has, fetch it again with the
`curl` line above (your settings live in `.env`, so nothing is lost).

### The published image
Every push to `main` builds `ghcr.io/spicy384/cisco-mpp-config-manager:latest` for
amd64 and arm64 through GitHub Actions; a tag such as `v1.2.0` also publishes `:1.2.0`
and `:1.2`, and every build is reachable as `:sha-<commit>`. The package is public, so
pulling needs no sign-in.

By default the compose files follow `latest`. To stay on a release until you choose to
move, put its number in a `.env` file next to the compose file:

```bash
echo "PBX_VERSION=1.0.3" >> .env
docker compose up -d
```

[`.env.example`](.env.example) lists the other settings that can go there.

### Building it yourself
Only needed when you are changing the app. From a clone:

```bash
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

That builds the image from the checkout under the same name, so it keeps running until
`docker compose pull` replaces it with the published one.

## Versions and updates

The footer shows the running version (from `package.json`) and, in the container, the
commit and build date baked in by the workflow. Once a day the app lists the image's tags
on GitHub Container Registry and, when a higher release than its own is published, the
footer says so with the `docker compose pull` to run; administrators can **Check now**.
Only the image name goes over the wire. To switch the check off, uncheck **Check daily for
a newer release** under **Settings → Version and updates** (administrators; takes effect at
once and is remembered in `app-settings.json`), or set `UPDATE_CHECK=false` in the
environment, which wins and locks the checkbox. Set `UPDATE_IMAGE` if you publish the
image under another name.

Releases are git tags: `git tag v1.2.3 && git push origin v1.2.3` builds and publishes
`ghcr.io/spicy384/cisco-mpp-config-manager:1.2.3` (and `:1.2`) from that commit, next to
the `:latest` that every push to `main` produces. Bump `version` in `package.json` in the
same commit so the footer and the update check agree. Dependabot opens weekly pull requests
for npm dependencies and GitHub Actions versions.

## Accounts and two-factor authentication
The app has its own sign-in. On first run it asks you to create an administrator, then
offers to enroll two-factor right away.

- **Passwords** are hashed with scrypt (salted, per-user). They are never stored or logged
  in plain text and never leave the server.
- **Two-factor** is standard TOTP (RFC 6238), so any authenticator works - Google
  Authenticator, Aegis, 1Password, Bitwarden. Enroll by scanning the QR code, or type the
  secret in by hand.
- **Recovery codes**: ten single-use codes are issued at enrollment and shown once. Save
  them - they are stored hashed and cannot be recovered, only regenerated.
- **A used TOTP code cannot be replayed**, including the one used to enroll. If you enroll
  and immediately sign out, wait for the next code.
- **Passkeys**: anyone can add passkeys under **Settings > Your account** (a phone, a laptop, a hardware
  key; up to ten) and then use **Sign in with a passkey** on the sign-in card. No username,
  password or code is asked for: the passkey needs the device plus a fingerprint, face or
  PIN, which is the same two-factor guarantee TOTP gives the password path. The password
  path stays exactly as it is, so a lost device just means signing in with the password
  and adding a new passkey. The browser requires HTTPS (localhost excepted) and reaching
  the app by a **hostname**, because a passkey is bound to the domain it was created on;
  on plain HTTP or an IP address the button is simply not shown. The domain and origin are
  taken from the request; `PASSKEY_RP_ID` and `PASSKEY_ORIGIN` override them for a proxy
  that rewrites hosts.
- **Lockout**: five failed attempts locks an account for 15 minutes. While it holds, every
  attempt gets the same answer whatever is typed, so the lock neither confirms a right
  password nor (names that are not accounts lock the same way) reveals which names exist.
- **Sessions** last 7 days, or 8 hours idle, and survive a restart. Sign out ends them
  immediately.
- **Replacing an authenticator** that is already set up takes your password or a current
  code, as turning two-factor off does, so a stolen session cannot swap in its own.
- **Security headers** are sent by the app itself, whatever is in front of it: a
  Content-Security-Policy that allows only the app's own scripts and styles and forbids
  framing, plus `X-Content-Type-Options`, `Referrer-Policy` and `Permissions-Policy`;
  `Strict-Transport-Security` is added when the app serves HTTPS or `COOKIE_SECURE=true`.
  API answers are marked `no-store`.
- **Saving cannot quietly hit the wrong target.** A save under a name that already exists
  on the PBX, or with no fields at all, is refused until you confirm it; a browser tab that
  still shows one PBX after the session moved to another is refused with a notice to
  reload; and a bulk rollback only runs on the PBX the batch was applied to.
- **The data files** (servers, change log, audit log, known host keys, snapshots) are
  written atomically. A file that cannot be read is an error rather than an empty start,
  so a damaged `known-hosts.json` refuses connections instead of trusting every host anew.
- **Search and drift patterns** are time-boxed, so an expensive regular expression is
  refused instead of stalling the app, and tag names are checked before anything is
  written, so a typo cannot produce malformed XML on a phone.

### Roles
| Role | Can do |
|---|---|
| Administrator | Everything, plus add/remove users, change roles, reset another user's two-factor, forget a changed SSH host key, and manage PBX servers: save, edit and delete profiles (host, sign-in, resync, status and log settings), connect to a host that is not a saved profile, try a typed resync command, and clear a change log |
| User | Connect to a saved PBX server, edit and bulk edit configs, restore, resync with the profile's command, read a phone's logs, read the change log |
| Viewer | Connect to a saved PBX server and look: open phones, preview a bulk edit, read history and the change log. Cannot change anything on the PBX or in the app, cannot read a phone's logs, and sees `********` in place of passwords and other secrets unless an administrator allows otherwise |

Server profiles are an administrator's job because they hold commands the app runs on the
PBX over SSH and decide which host receives the PBX password; a profile is, in effect, a
shell on that machine.

**Secrets and viewers.** By default a viewer never receives SIP passwords, admin
passwords, PINs, SNMP community strings, keys, or the sign-in parts of provisioning URLs
and rules: the server sends `********` in their place, in the editor, history, compare,
templates and bulk-edit previews, and withholds anything that would let one be guessed
(file hashes, a preview or search that tests a secret's value). An administrator switches
this under **Settings > Privacy > Hide passwords and other secrets from viewers**; turn it
off if your viewers need to read a phone's SIP password. Users and administrators always
see the real values, and the change log, Find and the drift report hide secrets from
everyone as before.

Roles are enforced by the server on every request, not just hidden in the interface. An
administrator sets a role when adding an account and can change it later from **Settings > Users**;
nobody can change their own role, and the last administrator cannot be demoted.

Every write records **which user made it** in the Change Log. Entries written before
authentication existed show `-`.

### If someone loses their authenticator
An administrator opens **Settings > Users** and clicks **Reset MFA**. That user can then sign in with
their password alone and enroll again. If the *only* administrator is locked out, stop the
container, edit `users.json` in the data directory, set `"mfaEnrolled": false` and
`"totpSecret": null` on that account, and start it again.

### Signing in to the PBX with a key
By default the app signs in to a PBX with a password that someone types each time. It can
use an SSH key instead:

1. Under **Settings > SSH key**, an administrator presses **Create key**. The app makes an
   ed25519 key pair and shows the public half.
2. On the PBX, as the user the app connects as, add that line to `~/.ssh/authorized_keys`:

   ```bash
   mkdir -p ~/.ssh && chmod 700 ~/.ssh
   echo 'ssh-ed25519 AAAA... pbx-mpp-config-manager' >> ~/.ssh/authorized_keys
   chmod 600 ~/.ssh/authorized_keys
   ```

3. Under **Settings > PBX servers**, set that server's *Sign in to the PBX with* to
   *The app's SSH key* and save it.

From then on the connection bar shows no password box for that server, and if its
connection drops the app reconnects by itself.

Things to weigh before turning it on:

- **Anyone who can sign in to the app can connect to that PBX**, including read-only
  viewers, because there is no longer a PBX password to know. Who may change things is
  still decided by their role.
- **The private key is in the data directory** (`ssh/id_ed25519`). Whoever holds a copy of
  that volume or its backups can reach the PBX as that user, so protect them accordingly.
- It is a good moment to stop using `root`: create a dedicated user on the PBX that can
  write the provisioning directory and run the resync command (see *If resync does not
  work*), and install the key for that user only.
- **Replace key** makes a new pair; every PBX refuses the app until the new public key is
  installed. **Remove key** deletes the app's copy but cannot remove it from any PBX: take
  the line out of `authorized_keys` there.

To use a key you already have, mount it into the container and set `SSH_KEY_FILE` to its
path; the app then shows its public half and leaves creating and removing it to you. The
host-key check described below applies to key sign-in exactly as it does to passwords.

### Audit log
The Change Log records what was done to phone configs. The **Audit Log**, on the Reporting
page and visible to administrators only, records what was done to the app itself:

- every sign-in and failed attempt, with the method (password, authenticator code, recovery
  code, passkey) and the address it came from; lockouts; sign-outs
- password changes, two-factor enabled, disabled or reset, passkeys added or removed
- users created or deleted and role changes
- server profiles and templates saved or deleted
- connecting to and disconnecting from a PBX, connections that dropped on their own, and
  refused attempts such as a changed host key
- a stored host key being forgotten, the SSH key being created, replaced or removed, and the
  change log being cleared
- a phone's logs being read, and by whom
- anything a read-only account tried to do and was refused

It can be filtered, narrowed to failures, and exported as CSV. It is kept in
`audit-log.json` in the data directory, newest 5,000 entries (`AUDIT_KEEP`), and
deliberately cannot be cleared from the app.

Behind a reverse proxy every request arrives from the proxy, and believing its
`X-Forwarded-For` is your choice. Unset, only a proxy on the same host is believed, so
behind a proxy elsewhere every client appears as the proxy: the sign-in throttle is shared
and the log shows the proxy's address. Set `TRUST_PROXY` to the proxy's address (for
example `TRUST_PROXY=192.168.1.20`) or to `1` when the proxy is the only way in, to record
real clients. `TRUST_PROXY=uniquelocal` believes any private-network peer, which is
convenient but lets a client that reaches the app directly on that network claim any
address. The start-up log says which is in force.

### SSH host keys
The app works like OpenSSH's `known_hosts`. The first time it connects to a PBX it
records the SSH host key fingerprint (shown in the connection bar, in the same
`SHA256:...` form as `ssh-keygen -lf`). Every later connection must present the same
key, or the connection is refused **before the password is sent** and both fingerprints
are shown.

A changed key means one of two things: the PBX was rebuilt or its SSH keys regenerated,
or something between you and the PBX is intercepting the connection. Check the new
fingerprint against the PBX itself before trusting it:

```bash
ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub
```

(Use the key file matching the type the server negotiated - `ed25519`, `ecdsa` or
`rsa`.) If it matches, an administrator clicks **Forget stored key and reconnect**.
Remembered keys live in `known-hosts.json` in the data directory.

### HTTPS
The app serves plain HTTP by default, which is fine on loopback. Turn on TLS when anything
crosses a network - in particular when a reverse proxy runs on a **different host**, because
that hop would otherwise carry passwords, TOTP codes and session cookies in clear text.

**Self-signed, generated for you.** Set `TLS_ENABLED=true` and the app creates a certificate
in `/data/tls` on first boot and reuses it afterward, regenerating when it is missing,
unreadable, or within 30 days of expiry:

```yaml
environment:
  TLS_ENABLED: "true"
  TLS_HOSTS: "pbx-manager,192.168.1.50"   # names and IPs the cert should cover
  COOKIE_SECURE: "true"
```

`TLS_HOSTS` is optional but worth setting: it becomes the certificate's Subject Alternative
Names, so the address your proxy connects to is actually covered. `localhost`, `127.0.0.1`
and the container hostname are always included.

A self-signed certificate is fine as a **reverse proxy upstream**, because proxies do not
verify upstream certificates by default. A browser connecting directly will warn.

**Bring your own certificate.** Set both `TLS_CERT` and `TLS_KEY` and they take precedence
over generation:

```yaml
environment:
  TLS_CERT: /certs/fullchain.pem
  TLS_KEY: /certs/privkey.pem
  COOKIE_SECURE: "true"
volumes:
  - /opt/pbx-certs:/certs:ro
```

The folder must hold the files themselves, readable by user 1000, which is who the app runs
as in the container. Certbot's own folders do not qualify; see
[What about Let's Encrypt?](#what-about-lets-encrypt) for the one-line fix.

The app exits with an explanation rather than quietly falling back to HTTP if TLS is
requested but cannot be set up.

### What about Let's Encrypt?
There is no ACME client built in, and for the usual setup you do not want one:

- **Your proxy already does it.** Nginx Proxy Manager, Caddy and Traefik all obtain and renew
  Let's Encrypt certificates for the browser-facing side. That is the leg that needs a
  publicly trusted certificate.
- **This app usually cannot pass validation.** HTTP-01 and TLS-ALPN-01 need the app reachable
  from the internet on port 80/443 at the public name. An internal PBX tool normally is not.
- **It would buy nothing on the proxy hop.** Proxies do not verify upstream certificates, so
  a trusted certificate is no more protective there than the generated self-signed one.

**If you want HTTPS without an existing proxy**, use [`deploy/caddy/`](deploy/caddy): Caddy
runs alongside the app on the same host and proxies to it over an internal Docker network, so
nothing but Caddy is exposed. One setting chooses the certificate: Let's Encrypt (obtained
and renewed automatically; needs a real domain pointing at the host and inbound TCP 80 and
443), a self-signed one from Caddy's own authority (works anywhere, including for an IP
address), or a certificate you already have.

If you do want a real certificate on the app itself - for example to reach it directly by
hostname without warnings - obtain it with any ACME client that supports **DNS-01** (certbot,
acme.sh, lego), which needs no inbound access, and point `TLS_CERT`/`TLS_KEY` at the result.

**Do not mount certbot's folders directly.** The files in `/etc/letsencrypt/live/<domain>`
are links into `../../archive`, so mounting that folder leaves them pointing at nothing, and
both folders are readable by root only while the app runs as user 1000. Either way the app
stops with *TLS_CERT points at a file that does not exist*. Have certbot copy the pair to a
folder the app can read, and restart it, each time a certificate is issued or renewed:

```bash
sudo install -d -m 750 -o 1000 -g 1000 /opt/pbx-certs
sudo certbot certonly --dns-cloudflare -d pbx.example.com \
  --deploy-hook 'install -m 640 -o 1000 -g 1000 "$RENEWED_LINEAGE/fullchain.pem" "$RENEWED_LINEAGE/privkey.pem" /opt/pbx-certs/ && docker restart pbx-manager'
```

Then mount `/opt/pbx-certs` at `/certs` as shown above. The hook is remembered, so renewals
repeat it by themselves; certificates are only read when the app starts, which is why it ends
with a restart. (The Caddy example does not need this: Caddy runs as root, so
`deploy/caddy` mounts `/etc/letsencrypt` whole.)

### Behind Nginx Proxy Manager
Use NPM purely for TLS and hostname routing and let the app's own sign-in handle
authentication. **Leave `TRUST_PROXY_AUTH` off** - that setting is only for proxies that
authenticate *for* the app (see [Behind an authentication proxy](#behind-an-authentication-proxy)).

The tidiest arrangement puts both containers on one Docker network so nothing is published
on the host at all:

1. Find the network NPM runs on (often `npm_default`):
   ```bash
   docker inspect <npm-container> --format '{{range $k,$v := .NetworkSettings.Networks}}{{$k}}{{end}}'
   ```
2. In `docker-compose.yml`, **delete the `ports:` block** and join that network:
   ```yaml
   services:
     pbx-manager:
       # ports:                      <- removed; only the proxy needs to reach it
       networks:
         - proxy
   networks:
     proxy:
       name: npm_default             # whatever step 1 printed
       external: true
   ```
3. Set `COOKIE_SECURE=true` so the session cookie is only sent over HTTPS:
   ```yaml
   environment:
     COOKIE_SECURE: "true"
   ```
4. `docker compose up -d`
5. In NPM add a Proxy Host:
   - **Domain**: your hostname
   - **Scheme**: `http`
   - **Forward Hostname**: `pbx-manager` (the container name)
   - **Forward Port**: `3000`
   - **Block Common Exploits**: on
   - **Websockets Support**: not needed; the app polls over plain HTTP
   - **Cache Assets**: safe either way; scripts and styles are addressed by version
     (`/app.js?v=1.0.0`), and a page left open across an upgrade offers to reload
   - **SSL tab**: request a certificate and turn on **Force SSL** and **HTTP/2**

Set `TRUST_PROXY` to the address of the machine running Nginx Proxy Manager (for example
`TRUST_PROXY=192.168.1.20`) so the sign-in throttle and the audit log see the real client
rather than the proxy; without it the app ignores the proxy's `X-Forwarded-For`. Lockout
is tracked per account rather than per IP, so it works either way.

#### When NPM is on a different host
A shared Docker network is not available across machines, so the app has to listen on the
network and NPM forwards to it. That hop leaves the machine, so **encrypt it**:

1. Publish on the LAN address rather than loopback, and turn on TLS:
   ```yaml
   ports:
     - "192.168.1.50:3000:3000"     # this host's LAN IP, not 0.0.0.0
   environment:
     TLS_ENABLED: "true"
     TLS_HOSTS: "192.168.1.50"      # whatever NPM will connect to
     COOKIE_SECURE: "true"
   ```
2. Firewall port 3000 so only NPM's address can reach it.
3. In NPM set **Scheme** to `https`, Forward Hostname to `192.168.1.50`, Forward Port `3000`.
   NPM does not verify the upstream certificate, so the self-signed one is accepted.

Without step 1 the browser-to-NPM leg is encrypted and the NPM-to-app leg is not, which
leaves credentials readable by anything on the path between the two LANs.

If you would rather keep the hop unencrypted, that is a deliberate choice: restrict it by
firewall and be aware that anyone able to observe traffic between those networks can read
sign-ins and replay session cookies.

> **Check the startup log after switching.** It prints `Session cookie: Secure ...` once
> `COOKIE_SECURE=true` is in effect. If you set that flag while still serving plain HTTP,
> sign-in will silently fail - the browser accepts the cookie but never sends it back.

### Behind an authentication proxy
If you would rather have Authelia, Authentik or oauth2-proxy handle sign-in, set:

```
TRUST_PROXY_AUTH=true
PROXY_USER_HEADER=remote-user
```

The app then trusts that header to name the signed-in user, who must still exist as an
account here (create them first, password unused). **Only enable this when the proxy strips
the header from incoming client requests and the app is not reachable any other way** -
otherwise anyone who reaches the port can impersonate any user by setting the header. The
app prints a warning at startup whenever this mode is on.

## Example template
`examples/default-template.xml` is a complete 441-field Cisco MPP `flat-profile` config used
as the fallback "Default Template". Every value in it is a **placeholder**:

| Field | Placeholder |
|---|---|
| `Admin_Passwd`, `Admin_Password`, `Password_1_` | `12345` |
| `Proxy_1_`, `Profile_Rule`, `Picture_Download_URL` | `192.168.1.10` |
| `Station_Display_Name` | `Reception - 1001` |

> **Change these before provisioning any real phone.** Loading this template and creating a
> config would set the phone's admin password to `12345` and point it at a proxy that almost
> certainly is not yours. It exists so the editor opens with a realistic field set, not as a
> deployable config.

To make your own the default, drop it at `data/default-template.xml` (that directory is
gitignored) or point `DEFAULT_TEMPLATE_PATH` at it. Either takes precedence over the example.

## Notes
- **SFTP passwords are never persisted** - you type them at connect time, or use an SSH key
  and type nothing. Only the profile
  (host, port, username, remote directory, SIP server and resync command) is saved.
- **Values are preserved exactly as written.** Leading zeros, trailing decimal zeros and
  the like survive unchanged, so an extension of `0903` stays `0903` rather than becoming
  `903`.
- Phone configs contain SIP and admin passwords in plain text; that is how Cisco MPP
  provisioning works. The change log redacts them, but the config files themselves and
  `data/templates.json` do not.
- XML is rebuilt on save, so formatting and comments may differ from the source file. Bulk
  edit only rewrites files it actually changes, so unaffected files are left untouched.
- If the connection drops during a bulk apply, the job still finishes: files already written
  are logged and can be rolled back, and the rest are listed as not attempted.
- **PBX connections are shared**: once someone connects a PBX, any signed-in user can work
  through that connection. The change log records who did what, but users are not isolated
  from one another. Give accounts only to people you would trust with the PBX password.
- The `data/` directory holds accounts, sessions, saved servers, templates, remembered SSH
  host keys, kept file versions and the change log. It is gitignored and must stay that
  way - it contains password hashes, TOTP secrets, and templates and kept versions that
  carry phone passwords in plain text.
- Values are trimmed of leading and trailing whitespace when a config is parsed.

## License
MIT - see [LICENSE](LICENSE).
