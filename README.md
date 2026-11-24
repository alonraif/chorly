# Chorly

A family chores hub: parents create chores, kids mark them done on their phones, parents approve, kids earn. A shared shopping list and a family map keep everyone in step, in Hebrew or English.

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/parent-phone.png" alt="Parent home on a phone: approvals, overdue chores and today's progress for each person"></td>
    <td width="33%"><img src="docs/screenshots/kid-home.png" alt="Kid's page on a phone: today's chores, balance and what's coming up"></td>
    <td width="33%"><img src="docs/screenshots/map-phone.png" alt="Family map on a phone with people, places and errands"></td>
  </tr>
  <tr align="center">
    <td>Parents run the week</td>
    <td>Kids check chores off and earn</td>
    <td>Everyone's on the map</td>
  </tr>
</table>

**Contents:** [User guide](#user-guide) · [Production on this Mac](#production-on-this-mac-docker-desktop) · [Family locator](#family-locator) · [Phones](#phones-install--notifications) · [Local development](#local-development)

- `apps/api`: NestJS + Prisma (Postgres). Served under `/api`.
- `apps/web`: Next.js 14, installable as an app (PWA) with push notifications.
- `apps/worker`: scheduler that generates chore occurrences and sends reminders.
- `packages/shared`: shared Zod schemas + types.
- `mobile`: Android app, a Capacitor wrapper around the live site.

Single family per install. The first visitor sets up the family (`/register`); after that, setup is locked and parents add members on **Family** (`/admin/users`, under **Account** on a phone). Anyone who signs in needs an email + password (any address works, it's only a username).

Login uses an httpOnly session cookie (90 days). Parents (`role=parent`) can manage everything; kids can only see and complete their own chores, and use reminders, the shopping list and the map. Chores can also be assigned to parents, themselves or each other: they check them off under **My chores** and it counts as approved straight away. Only kids earn rewards.

## User guide

The screenshots show a made-up family, the Levys.

### Getting started

1. Open Chorly and choose **Set up your family**. Enter the family name, your name, an email and a password. This only happens once: everyone else is added from inside the app.
2. Go to **Family → Add member** (on a phone, tap your picture for **Family**) and add each kid, and any other parent. Pick a name, an email or username, a password of at least 8 characters, and a language.
3. Add a few chores (below).
4. Each person signs in on their own phone, [installs Chorly](#phones-install--notifications) and turns on notifications under **Account**.

<img src="docs/screenshots/login.png" alt="Sign-in screen with a language switch" width="260">

### Parents: your week at a glance

**Home** shows what needs you first: chores waiting for approval and anything overdue. Below that is each person's progress today (tap someone to see only their chores) and a calendar you can switch between **Day**, **Week** and **Month**.

![Parent home on a computer](docs/screenshots/parent-home.png)

Tap a chore in the calendar to **Change time or who** for that one occurrence, **Edit the chore** for all upcoming ones, or **Skip just this one**.

<img src="docs/screenshots/instance.png" alt="A chore's details with options to reschedule, edit or skip it" width="640">

### Parents: adding chores

Tap **New chore** (the **+** button on a phone), or a suggestion under **Chores → Quick add**.

![The New chore form](docs/screenshots/new-chore.png)

- **Who does it?** Pick one person or several. With several, **Each does it** gives everyone their own copy ("clean your room"), **Take turns** rotates it between them ("dishes"), and **Together** makes one shared chore ("fold laundry"): anyone can check it off for everyone, and kids on it split any reward. A parent's check-off counts as approved straight away.
- **How often?** **Once**, **Daily**, **Weekly** on the days you choose, **Monthly** on the first or last of a weekday, or **After done**, where the next one is due a number of days after the last was finished.
- **Pays a reward** adds the amount to a kid's balance when the chore is approved.
- **More options:**
  - **Ends**: when a repeating chore stops.
  - **Counts as late after**: how long after the due time it turns overdue.
  - **Tied to a place**: the kid can mark it done only while at a family place (**Be there**), or after visiting it that day (**Visit that day**).
  - **Skip people who are away**: leaves out anyone marked Away.
  - **Save as a suggestion**: adds it to Quick add.

**Chores** lists everything your family does, with a filter by person. Tap a chore to edit it (changes apply to upcoming occurrences) or delete it (rewards already approved stay). **Edit** next to Quick add changes the suggestions.

![The Chores page with Quick add suggestions](docs/screenshots/chores.png)

### Parents: approving and paying

When a kid finishes a chore it lands in **Approvals**, with their photo or video if they added one. You can change the reward before approving, or use **Approve all**. **Reject** sends the chore back to not done, with an optional reason, and pays nothing. The **Overdue** list below is where you reschedule or skip what was missed. The **⋯** button on a waiting chore has the same options as tapping it on Home.

![Approvals with two chores waiting and one overdue](docs/screenshots/approvals.png)

**Family** shows each kid's balance. **Mark paid** resets it to zero once you've handed over the money. **See Noa's view** opens the app as that kid sees it. Tap a member to edit them or reset their password; turn on **Away** for a kid on a trip or at camp, and new chores skip them.

![The Family page with balances](docs/screenshots/family.png)

Parents' own chores are under **My chores**. Tapping one approves it right away, and tapping it again takes it back. The chips at the top show anyone else's list, read-only.

### Kids: doing chores

Your page shows how far along you are today, your balance, today's chores, anything you missed from the past week, and what's coming up.

1. Tap a chore.
2. Choose **Mark done**, or **Add proof** to take a photo or a video of up to 15 seconds. Proof only comes from the live camera, not the gallery.
3. It now says **Waiting for a parent to approve**. Tap it again if you change your mind.
4. Once approved you get a star, and any reward joins your balance. If a parent rejects it, it comes back as not done, with a notification and their reason if they gave one.

Tap your balance to see what you've earned and been paid.

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/kid-home.png" alt="Kid's page with today's chores and balance"></td>
    <td width="33%"><img src="docs/screenshots/kid-proof.png" alt="Popup asking whether to add proof or mark the chore done"></td>
    <td width="33%"><img src="docs/screenshots/kid-wallet.png" alt="Money sheet with balance, earnings and payouts"></td>
  </tr>
</table>

### Reminders

A reminder (or task) is a note from one family member to another, or to yourself: "drum lesson", "sign the permission slip", "bring your gym clothes". Unlike a chore, anyone can set one, kids included. It's for one person, needs no approval and pays nothing. Find them under **Reminders** (kids: the bell at the top), and on each kid's page under **Reminders**.

- **New reminder:** what it is, who it's for, and when. **When** is **No due time** (it stays on their list until they close it), **Once** on a date, or **Repeats** daily, weekly on the days you choose, or monthly on a day of the month. A time is optional: without one it's for the whole day.
- **Notifications:** the person it's for is told when you set it, and again at its time (all-day ones at 8:00). You're told when they close it.
- **Closing:** only the person it's for can close a reminder, with the circle or **Done / dismiss**. Done or dismissed, it's the same: closed. A repeating one comes back on its next day. A missed one stays open, marked late, until it's closed or the next one takes its place. **Undo** in its details takes a close back for a day.
- **Changing and cancelling:** only whoever set it can edit or cancel it, from its details.
- **Who sees what:** everyone sees every reminder, except that kids don't see the ones grown-ups set for each other or for themselves.

Reminders don't appear on the kitchen display.

### The shopping list

One list for the whole family, under **Shopping** (kids: the cart at the top). Everyone can add, change, check off and remove items.

- **Add:** type a name and press Enter. Separate several with commas, or paste a list from another app. Things you've bought before come up as you type.
- **Aisles:** items sort themselves into aisles, in Hebrew or English. If one lands in the wrong aisle, tap it and change it: it stays there from then on.
- **No doubles:** adding something that's already on the list changes nothing and tells you so. Spelling counts, so "milk" and "חלב" are two items.
- **Details:** tap an item for how much, a note such as "the green one", or to remove it. Each row shows who asked for it.
- **Check off:** tap the circle. The item moves to **Bought** with who got it and when, and a tap takes it back. Bought items leave the list after a day.
- **Urgent:** switch it on in an item's details. It moves to the top and the family gets one notification.
- **Going shopping:** **I'm going shopping** tells the family to add anything they need and shows you as out shopping until you tap **I'm done shopping**, or for two hours.
- **Stores:** add your supermarket as a place of type **Store**, and arriving there tells you how many items are on the list.
- **Buy again:** what the family buys most, a tap away. **Forget this item** on a bought item takes it out of suggestions.

Changes reach everyone within about 5 seconds while the list is open. If the signal drops in the store, carry on: changes are kept on the phone and sent when it's back. Chorly itself still needs a connection to open.

### The family map

Open **Map** (kids: the pin at the top). The first time, turn on **Share my location from this device** and choose what the family sees and for how long. Sharing is opt-in and per device, and you can change it any time from the chip in the toolbar.

![Choosing how to share your location](docs/screenshots/map-share.png)

| Mode | What the family sees |
|------|----------------------|
| **Exact** | Your spot on the map |
| **Nearby** | Only your neighbourhood, with no street or speed |
| **Paused** | That you paused, and nothing else |

![The family map on a computer](docs/screenshots/map-desktop.png)

- **Tap someone** to see their status, get directions, or send a sticker such as "Dinner's ready".
- **Heading to…** shares an estimated arrival, as a bubble on your picture.
- **Places** are spots like home and school. The family hears when someone arrives or leaves. Parents add them, from an address, a pin or their current location. A place can also pay a kid a reward on their first arrival each day.
- **Errands** are tasks pinned to a spot, like "Pick up milk". Whoever is closest gets a nudge, anyone can **Claim it**, and passing nearby reminds you.
- **Things** are the dog, a bike or the car. Add them and move them by hand.

<table>
  <tr>
    <td width="33%"><img src="docs/screenshots/map-person.png" alt="A family member's details with directions and stickers"></td>
    <td width="33%"><img src="docs/screenshots/map-places.png" alt="The list of family places"></td>
    <td width="33%"><img src="docs/screenshots/map-errands.png" alt="The list of open errands"></td>
  </tr>
</table>

In a browser or home-screen app, you only share while Chorly is open and on screen. The Android app keeps sharing with the app closed and after the phone restarts. See [Family locator](#family-locator) for the details and what's stored.

### Your account

Tap your picture for **Account**:

- **Profile picture**: from your gallery or the camera, then drag and zoom to frame it.
- **Language**: Hebrew or English, for the app and your notifications. Hebrew runs right to left.
- **Notifications**: turn them on for this device.
- **Choose notifications**: switch each type on or off.
- **Get the Android app**: shown in Android browsers.
- **Log out**

<table>
  <tr>
    <td width="66%"><img src="docs/screenshots/notifications.png" alt="Account sheet with language and notification choices"></td>
    <td width="33%"><img src="docs/screenshots/kid-hebrew.png" alt="The kid's page in Hebrew, laid out right to left"></td>
  </tr>
</table>

## Production on this Mac (Docker Desktop)

The stack in `docker-compose.yml`:

| service  | what it does |
|----------|--------------|
| caddy    | HTTPS with automatic Let's Encrypt certs, routes `/api` → api, everything else → web |
| api, web, worker | the app (one image built from `Dockerfile`) |
| postgres | database (not exposed outside Docker) |
| backup   | nightly `pg_dump` into `./backups`, keeps 14 days |
| ddns     | keeps the DNS record pointed at your home IP (opt-in profile) |
| cast     | keeps the chores board on a Nest Hub during the day (opt-in profile) |

### 1. DNS + dynamic IP

Pick a hostname, e.g. `chores.the-raifs.me`.

**Recommended: move DNS to Cloudflare (free).** GoDaddy only allows API access (needed for DDNS) on accounts with 10+ domains, so their API usually returns 403 for personal accounts. You keep the domain registered at GoDaddy and only change its nameservers:

1. Create a free Cloudflare account → *Add a site* → `the-raifs.me` → Free plan. It imports your existing records.
2. In GoDaddy → *Domain* → *DNS* → *Nameservers* → *Change* → enter the two Cloudflare nameservers.
3. In Cloudflare, add an `A` record `chores` → your current public IP, **DNS only** (grey cloud).
4. Create an API token: *My Profile → API Tokens → Create Token → Edit zone DNS* template, zone `the-raifs.me`.
5. `cp deploy/ddns/config.cloudflare.example.json deploy/ddns/config.json` and fill in the token and the Zone ID (on the domain's Overview page).

If you do have GoDaddy API access, use `deploy/ddns/config.godaddy.example.json` instead (keys from developer.godaddy.com, *Production*).

The ddns updater has a status page on its own port only inside Docker; check `docker compose logs ddns`.

### 2. Router

Forward TCP **80** and **443** (and UDP 443 optionally) to this Mac's LAN IP. Give the Mac a DHCP reservation so its LAN IP doesn't change.

### 3. Configure and start

```bash
cp .env.example .env
```

Edit `.env`: set `POSTGRES_PASSWORD` (`openssl rand -hex 24`) and VAPID keys (`npx web-push generate-vapid-keys`). Then:

```bash
docker compose --profile ddns up -d --build
```

Open `https://chores.the-raifs.me` and set up the family. Caddy gets the certificate on first request (DNS must already point at you and ports must be forwarded).

### 4. Keep the Mac serving

- Docker Desktop → Settings → General → *Start Docker Desktop when you sign in*.
- System Settings → Energy → *Prevent automatic sleeping when the display is off* (or `sudo pmset -a sleep 0`).
- All containers use `restart: unless-stopped`.
- Install the watchdog: `deploy/watchdog/install.sh`. Docker Desktop sometimes comes back from a restart or wake with ports 80/443 answering only on this Mac, so the site works here but nowhere else. Its log has lines like `rejected connection ... on fallback listener for loopback`. Every 2 minutes the watchdog checks the site through the Mac's LAN address. If that gets no answer twice in a row while `localhost` still answers, it recreates the caddy container, which fixes it. What it did is in `~/Library/Logs/chorly-watchdog.log`; nothing is written while all is well. By hand, the same fix is `docker compose up -d --force-recreate --no-deps caddy`.

### Updating

```bash
git pull
docker compose --profile ddns up -d --build
```

Database migrations run automatically when the api container starts.

### Chore photos and videos

Proofs live in the `chorly_proofs` Docker volume only until a parent approves or rejects the chore, then they're deleted. They aren't part of the nightly backup.

Profile pictures are stored in Postgres, so the nightly backup includes them.

### Kitchen display

A read-only board of today's chores for a Nest Hub or a tablet, with a large clock and date. It shows everyone who has chores today, parents included, gives people sharing a chore a joint column, and turns dark at sunset, worked out from your Home place. It shows names, chores and pictures, and how long the shopping list is with anything urgent on it, but no money, proofs or locations.

1. In the app, go to **Family → Kitchen display → Create link** and copy the link. It's shown once. **New link** replaces it and **Turn off** ends it.
2. Find the Hub's IP in the Google Home app (*Device → Settings → Device information*), and reserve it on the router so it doesn't change.
3. Add both to `.env`, along with the hours the board should be up:

   ```bash
   HUB_IP=192.168.10.18
   DISPLAY_URL=https://chores.the-raifs.me/display/...
   CAST_FROM=07:00
   CAST_UNTIL=21:00
   ```

4. Let Docker reach the Hub: System Settings → Privacy & Security → Local Network → turn Docker on, then restart Docker Desktop. If it's already on and the `cast` logs still show `Can't reach the Hub`, turn it off and on again, then restart Docker Desktop.
5. Start it:

   ```bash
   docker compose --profile ddns --profile cast up -d --build
   ```

The `cast` service checks the Hub every 30 seconds. If it's idle during those hours, the board goes back up. If it's playing something else, it's left alone until that ends. After `CAST_UNTIL` the board comes off. See what it's doing with `docker compose logs -f cast`. Casting relies on catt and DashCast, not on anything Google supports, so a Hub firmware update can break it.

For a tablet, open the link in a kiosk browser instead. The `cast` service isn't needed.

### Restore a backup

```bash
gunzip -c backups/chorly-YYYY-MM-DD.sql.gz | docker compose exec -T postgres psql -U chorly chorly
```

## Family locator

Everyone, kids included, can open the map (**Map** tab, or the pin at the top for kids) and turn on **Share my location from this device**. That card only asks once: after that, a chip in the map toolbar shows the sharing state and opens its settings. The switch is per device, so a laptop doesn't pull someone away from the phone in their pocket, and sharing is opt-in: the location only leaves the device once its owner turns this on.

The last known position is kept (`UserLocation`), plus a short trail (`LocationPoint`): a point every 40 m or 10 minutes from good fixes, kept two days, shown for the last 24 hours. The trail is only kept in Exact sharing, and each member can turn it off in the share sheet (**Show my trail**). Turning it off, pausing, switching to Nearby or stopping sharing deletes it. Turning sharing off deletes the position too. The map is drawn with MapLibre using free OpenFreeMap styles (Positron in light mode, Fiord in dark), which need no key.

**In a browser or installed web app, sharing only runs while Chorly is open and on screen.** They get no location once they're in the background or closed, on both iPhone and Android. Someone who leaves the app stays on the map at their last position, labelled with how long ago that was and faded after 10 minutes.

**The Android app keeps sharing on its own**, with a permanent "Sharing your location" notification while it does. From app 1.2 a native service in the app does the sharing, not the web page: closing or swiping the app away doesn't stop it, and with location set to **Allow all the time** it comes back by itself after the phone restarts or the app updates. It uses GPS and reports about every 10 seconds while the phone moves, and once it has stayed within about 50 m for 3 minutes it switches to wifi and cell positioning and reports every 2 minutes, which costs little battery. While still, it reports the spot it settled on, so a phone on a table doesn't wander around the house on the map. From app 1.3, with **Physical activity** allowed, the phone itself says when it starts walking, cycling or driving, which wakes GPS at once; a still phone then checks only every 2 minutes. The family's places are geofences on the phone too: crossing one's edge sends an accurate fix right away, so arrivals and departures are announced on time, and a geofence or a start of movement brings sharing back if the system had stopped it. The share sheet lists what the phone still needs, each with one tap to fix it: **Allow all the time**, **Precise location** (approximate location is off by a kilometre or two), **No battery limits** (some phones' battery savers stop background apps), and location switched on. A warning on the map page stays until they're done. App 1.1 still works, through the old background plugin, until it's updated.

**The server keeps only good positions.** Each report says how old its fix is, measured on the phone, and the map shows that age rather than when the report arrived, so a phone that was offline doesn't present an old position as live. A report is ignored when it's older than the position already stored, older than 10 minutes, much vaguer than a good fix from the last 3 minutes (a wifi or cell guess after GPS), or implies faster than about 300 km/h travel. While the Android app has reported in the last 15 minutes, a browser on the same account (a laptop left open) doesn't move the person. When a device sends no speed, it's worked out from two good fixes a few seconds apart.

### Places, alerts and the rest of the map

- **How you share.** The share sheet picks what the family sees (**Exact**, **Nearby** for only the neighbourhood, a couple of kilometres wide with no street or speed, or **Paused**, which shows as paused rather than silently disappearing) and for how long (an hour, until tonight, or until you stop). A timed share forgets the position by itself. Switching to Nearby blurs the stored position at once, on the server.
- **Places** (parents add them; everyone sees them): home, school, work, a favourite spot with a note, or anything else, each a circle on the map. The spot comes from an address (looked up through OpenStreetMap's Nominatim by the API, so the family's devices never talk to it), a pin on the map, or the phone's location. Arriving at or leaving one sends a push to the rest of the family (`placeAlerts`). A phone has to be well inside or outside the circle, with a decent fix, before it counts, so GPS jitter on the edge doesn't spam the family.
- **Chores meet the map.** Arriving at a *home* place sends the person today's open chores. Reminders for overdue and due-soon chores wait while someone is at a *school* or *work* place. A chore can be tied to a place (chore editor, more options): the child can mark it done only while at the place, or only after visiting it that day. Parents are exempt. A place can also pay a child a reward the first time they arrive each day.
- **Errands.** Pin a task on the map ("pick up milk"). The nearest sharing member gets a nudge and can claim it; passing within 300 m reminds whoever took it, or anyone if nobody has. Whoever pinned it isn't nudged, and hears when someone takes it and when it's done. Once taken, only that person or a parent can finish or give it back.
- **Things.** The dog, a bike, the car: put them on the map and move them by hand.
- **Stores.** Arriving at a *store* place tells the person how many items are on the shopping list, at most once every 3 hours.
- **Heading to…** Share an estimated arrival at a place, as a bubble on your avatar. The estimate is straight-line distance with a route factor, not a routing service.
- **Status.** Each person gets a battery chip and a status bubble worked out from where they are and how fast they move (home, school, walking, driving, asleep). People standing within 80 m of each other show as together. Someone on the move shows their speed (km/h) next to their name, on the map and in the list, with an arrow on their picture pointing the way they're going; a speed older than 3 minutes isn't shown. People that would collide on the map merge into one bubble with a count; places, errands and things merge among themselves, never with people. A bubble only splits once its members are a little further apart than what merged them, so a pinch near the edge doesn't make it flicker, and a bubble that gains or loses someone slides to its new spot instead of being replaced. People within 80 m of each other share one bubble at their spot that names them ("Alon, Adam and Valeria"), at any zoom, so a family at home always reads as one place; a tap on it goes there and asks which of them to look at. Any other bubble zooms in just far enough to split when tapped. People come first: a place's tag, or a bubble of places and pins, steps aside while it would cover someone. A tap on someone, in the list or on the map, flies the map to them and opens their card over the bottom of the map: status, battery, distance, directions, stickers (wave, come home, dinner's ready), their trail, and **Update location**. That sends a silent push to their Android app (1.3+), which answers with a fresh fix within seconds; the card says when it arrived, or that the phone didn't answer within a minute (switched off, no signal). It's for someone sharing from the Android app and not paused, at most every 30 seconds per person asked. A status that's out of date doesn't pretend otherwise: an old position shows no speed, battery or arrival estimate.
- **Phone alerts for parents.** Battery at or under 15% and not charging. A phone that stops reporting isn't announced: the map shows how old each position is.
- **Weekly recap** (Saturday 19:30, opt-in per member): time at the family's places over the past week, sent only to members who joined it, about members who joined it.

The only trail kept is `PlaceVisit`, the stays at the family's own places, and the worker deletes visits 14 days after they end (`location-watch`). Everything else is still the last known position only. Alert types can each be turned off under **Choose notifications**. Alerts for places work in Exact and Nearby, and Nearby still shows which of the family's places someone is at. Paused shares nothing.

## Phones (install + notifications)

- **Android app:** install the APK (see below), then tap **Turn on** next to **Notifications** under Account.
- **Android / Chrome:** open the site → menu → *Install app*, then tap **Turn on** next to **Notifications** under Account.
- **iPhone (iOS 16.4+):** open in Safari → Share → *Add to Home Screen*, open Chorly from the icon, then tap **Turn on** next to **Notifications** under Account. iOS only allows web push for home-screen apps.

**Approving from the notification.** A "ready for approval" push has an **Approve** button that approves as the signed-in parent without opening Chorly, and shows the kid's photo when they took one (clips aren't shown; they're still in Approvals). The notification then says it was approved, or that someone already took care of it; if approving fails (signed out, offline) it says so and a tap opens Approvals. A paid chore with no set amount has no button, since the parent has to type one. Where it works: the Android app 1.5+ (button and photo), Chrome and Edge on Android and Windows (button and photo), Chrome on a Mac (button; macOS doesn't show notification images). Safari and iPhones show the plain notification.

### Android app

`mobile/` is a Capacitor wrapper that loads the live site, so web and API deploys reach it without a new APK. Rebuild only when something in `mobile/` changes (plugins, permissions, icon, the location service in `android/app/src/main/java/me/theraifs/chorly/location/`); bump `versionCode` in `mobile/android/app/build.gradle` first. Deploy the web and API before publishing an APK that needs them: the site has to know the app's plugins before the app arrives.

Building needs JDK 21 and the Android SDK (platform 35, build-tools 35):

```bash
cd mobile
npm install
export JAVA_HOME=/opt/homebrew/opt/openjdk@21 ANDROID_HOME=/opt/homebrew/share/android-commandlinetools
npm run apk
```

The APK is copied to `deploy/apk/chorly.apk`, with its version in `deploy/apk/version.json`. Family members download it under **Account → Get the Android app** (signed-in Android browsers only). From app 1.6 on, the app updates itself: when the server has a higher `versionCode`, **Account → Update to Chorly x.y** downloads the APK and opens Android's installer (the first time, Android asks to let Chorly install apps). A new build goes live right away, with no deploy. It's signed with `mobile/android/chorly-release.keystore` and the passwords in `keystore.properties`, both outside git. Back them up: phones only accept an update signed with the same key.

**Notifications** go through Firebase, so they need a free Firebase project with an Android app using the package name `me.theraifs.chorly`:

1. Put its `google-services.json` in `mobile/android/app/` and rebuild. An APK built without it works, but offers no notifications.
2. In *Project settings → Service accounts*, generate a private key and put it in `.env` as `FIREBASE_SERVICE_ACCOUNT` (`base64 -i key.json`), then `docker compose up -d`.

Notifications sent:
- Kid marks a chore done → parents ("ready for approval").
- Parent approves → kid (with reward).
- Parent rejects → kid (with the reason, if given); the chore goes back to not done.
- 07:00 today's chores.
- 30 minutes before a chore's due time → the kid (once per chore; only chores with a time set, none during quiet hours `21:00-07:00`).
- 17:00 + 20:00 overdue chores → the kid. Each chore at most once a day, and only for 3 days after it was due.
- 20:00 overdue chores across the family → parents.
- Saturday 19:00 weekly summary: kids get their own week, parents get the family's.
- Every 5 minutes, `location-watch`: ends timed shares, alerts parents to low batteries, and tidies old visits, trail points, errands and trips.
- Saturday 19:30 map recap for members who opted in.
- Shopping item marked urgent, or someone going shopping → the rest of the family. Adding an ordinary item sends nothing.
- Arriving at a store place → that person, if anything is on the list.

Nobody is notified about their own action (a parent approving their own chore, say). Each member can turn any type off under **Account → Choose notifications**; this applies to email too.

Times are configurable with `CRON_*` env vars on the worker (see `apps/worker/src/scheduler.ts`), plus `DUE_SOON_MINUTES`, `OVERDUE_MAX_DAYS` and `QUIET_HOURS`.

## Local development

```bash
pnpm install
docker compose -f docker-compose.dev.yml up -d
cp apps/api/.env.example apps/api/.env
cp apps/worker/.env.example apps/worker/.env
pnpm db:generate
pnpm db:migrate
pnpm db:seed   # optional sample family; password Password123!
pnpm dev
```

- Web: http://localhost:3000 (proxies `/api` to the API on :4000)
- Swagger: http://localhost:4000/api/docs (when `ENABLE_SWAGGER=true`)

Run a worker job once:

```bash
pnpm --filter chorly-worker generate
pnpm --filter chorly-worker reminders:morning
pnpm --filter chorly-worker reminders:due-soon
pnpm --filter chorly-worker reminders:overdue
pnpm --filter chorly-worker reminders:parents
pnpm --filter chorly-worker summary:weekly
pnpm --filter chorly-worker location:watch
pnpm --filter chorly-worker summary:places
```
