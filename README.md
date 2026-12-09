# Malith-MD — WhatsApp Bot

**Bot එකේ නම:** Malith-MD
**Owner:** Malith Nirmal
**Version:** 2.0.0

Baileys (WhatsApp Web multi-device) පාවිච්චි කරලා හදපු public WhatsApp bot එකක්. අනිත් අයට site එකෙන් pair කරගන්න පුළුවන්. Commands 94ක් තියෙනවා — Main 23, Download 12, Group 29, Tools 20, Owner 10.

---

## ⚠️ මුලින්ම කියවන්න — වැදගත්!

- **ඔබේ main WhatsApp number එක bot එකට පාවිච්චි කරන්න එපා.** අලුත් number එකක් / දෙවැනි number එකක් පාවිච්චි කරන්න.
- WhatsApp bot (Baileys) කියන්නේ WhatsApp එකේ official විදිය නෙවෙයි — **number එක ban වෙන්න පුළුවන්.** මේ risk එක තේරුම් අරගෙන පාවිච්චි කරන්න.
- **`session/` folder එකයි, `creds.json` එකයි කාටවත් දෙන්න එපා.** ඒවා දුන්නොත් ඒ කෙනාට ඔබේ WhatsApp account එකට ඇතුළු වෙන්න පුළුවන්.
- Free hosting වල bot එක 100% වෙලාවම online තියෙන්නේ නැහැ — host එක sleep වුණොත් bot එකත් off වෙනවා.

---

## 1. අවශ්‍ය දේවල්

- Node.js 18 හෝ ඊට වැඩි (PC එකේ / phone එකේ Termux වල)
- GitHub account එකක් (free)
- Koyeb හෝ Render account එකක් (free — deploy කරන්න)
- WhatsApp තියෙන phone එකක් (pair කරන්න)

---

## 2. Phone එකේ / PC එකේ run කරන විදිය

### පියවර 1 — Code එක ගන්න

```bash
git clone <ඔබේ GitHub repo link එක>
cd malith-md-bot
```

### පියවර 2 — Install කරන්න

```bash
npm install
```

### පියවර 3 — Owner number එක දාන්න

`config.js` file එක open කරලා `ownerNumber` එකට ඔබේ number එක දාන්න — country code එකත් එක්ක, `+` නැතුව. උදාහරණයක්: `94712345678`.

### පියවර 4 — Bot එක start කරන්න

```bash
npm start
```

### පියවර 5 — Pair කරන්න (විදිය 2ක් තියෙනවා)

**විදිය A — Pairing site එකෙන් (ලේසිම):**

1. Browser එකේ `http://localhost:3000` open කරන්න.
2. ඔබේ WhatsApp number එක type කරන්න (country code එකත් එක්ක).
3. **Get Pairing Code** click කරන්න — ඉලක්කම් 8ක code එකක් එනවා.
4. Phone එකේ WhatsApp open කරලා: **Settings → Linked Devices → Link a device → Link with phone number instead** — code එක type කරන්න.

**විදිය B — QR code එකෙන්:**

Terminal එකේ පෙන්නන QR code එක WhatsApp **Linked Devices → Link a device** වලින් scan කරන්න.

Pair වුණාම terminal එකේ `✅ Malith-MD connected` කියලා පෙන්නනවා.

### පියවර 6 — Test කරන්න

WhatsApp එකේ bot number එකට `@menu` කියලා message එකක් යවන්න. Menu එක එනවා නම් bot එක වැඩ!

---

## 3. Free hosting එකට deploy කරන විදිය (Koyeb)

1. Code එක GitHub repo එකකට push කරන්න.
2. [koyeb.com](https://www.koyeb.com) එකේ free account එකක් හදන්න.
3. **Create Service → GitHub** — ඔබේ repo එක තෝරන්න.
4. Build command: `npm install` — Run command: `npm start`.
5. Environment variable එකක් දාන්න: `PORT` = `8000` (Koyeb auto දෙනවා නම් අවශ්‍ය නැහැ).
6. Deploy වුණාම Koyeb දෙන link එක තමයි pairing site එක — අනිත් අයට ඒ link එක දෙන්න.

**Render වලත් ඒ විදියටම පුළුවන්:** [render.com](https://render.com) → New Web Service → repo එක තෝරන්න → Build: `npm install`, Start: `npm start`. (Free plan එකේ 15 min inactive වුණොත් service එක sleep වෙනවා — ඒක සාමාන්‍යයි.)

> **Deploy වුණාට පස්සේ:** pairing site එකේ number එක දාලා pair කරපු කෙනාගේ number එකෙන් bot එක run වෙන්නේ නැහැ — pair කරන්නේ bot එක run වෙන number එක විතරයි. අනිත් අයට bot එක පාවිච්චි කරන්න පුළුවන් ඒ number එකට message කරලා / group වලට add කරලා.

---

## 4. Commands

Prefix එක `@` (වෙනස් කරන්න `@setprefix <new>` — owner විතරයි).

| Menu | Commands |
|---|---|
| **Main** | `@ping` `@alive` `@system` `@menu` `@help` `@settings` `@setprefix` `@setmode` `@type` `@apply` `@autotoggle` `@getdp` `@setppfull` `@forward` `@setcjid` `@setcsong` `@showcset` `@resetcset` `@dbstatus` `@fsdb` `@syncdb` `@backupsettings` `@restoresettings` |
| **Download** | `@cinesub` `@cinesub2` `@cinetv` `@cinetv2` `@sinhalasub` `@subz` `@cineverse` `@song` `@video` `@tt` `@fb` `@ig` |
| **Group** | `@kick` `@add` `@promote` `@demote` `@mute` `@unmute` `@lock` `@unlock` `@setname` `@setdesc` `@link` `@revoke` `@tagall` `@hidetag` `@admins` `@groupinfo` `@requests` `@approve all` `@reject all` `@antilink` `@antilinkact` `@antispam` `@warn` `@resetwarn` `@warns` `@welcome` `@goodbye` `@gsettings` `@leave` |
| **Tools** | `@sticker` `@toimg` `@tourl` `@take` `@poll` `@pollmenu` `@pollresult` `@ai` `@tr` `@tts` `@weather` `@qr` `@short` `@lyrics` `@currency` `@remind` `@daily` `@reminders` `@delremind` `@disappear` |
| **Owner** | `@privacy` `@block` `@unblock` `@blocklist` `@stats` `@chinfo` `@chpost` `@sessions` `@delsession` `@broadcast` |

Menu එකේ පෙනුම: image එකක් + COMMANDS PANEL එක (Runtime, Owner, Version, Memory, Platform) + "Tap Select Category below" + Select Category / Ping / Alive buttons.

---

## 5. Settings

Settings save වෙන්නේ `settings.json` file එකේ — database එකක් අවශ්‍ය නැහැ. Group settings (welcome / antilink / antispam) හැම group එකකටම වෙන වෙනම save වෙනවා.

- `@settings` — bot settings බලන්න
- `@gsettings` — group settings බලන්න
- `@backupsettings` — settings backup එකක් ගන්න (owner විතරයි)
- `@restoresettings` — backup එකෙන් restore කරන්න (owner විතරයි)

---

## 6. ප්‍රශ්න ආවොත්

| ප්‍රශ්නය | විසඳුම |
|---|---|
| QR / pairing code එන්නේ නැහැ | Bot එක restart කරන්න (`npm start`). Phone එකේ internet තියෙනවද බලන්න. |
| `Logged out` කියලා පෙන්නනවා | `session/` folder එක delete කරලා ආයෙ pair කරන්න. |
| Bot එක offline යනවා | Free host එක sleep වෙලා — Koyeb / Render dashboard එකෙන් service එක wake කරන්න. |
| Command එකක් වැඩ කරන්නේ නැහැ | Prefix එක `@` ද කියලා බලන්න. Group command නම් bot එක admin ද කියලා බලන්න. |
| Sticker වැඩ කරන්නේ නැහැ | Host එකේ `ffmpeg` install වෙලා තියෙන්න ඕන. |

---

## 7. Files

```
malith-md-bot/
├── index.js            — bot එක start වෙන්නේ මෙතනින්
├── config.js           — bot name, owner number, prefix, port
├── settings.json       — settings (database නැතුව)
├── package.json        — dependencies
├── lib/                — settings, menu UI, helpers
├── commands/           — Main, Download, Group, Tools, Owner
├── server/             — pairing website (Express)
├── public/             — pairing site page (index.html)
├── assets/menu.jpg     — @menu එකේ පෙන්නන image එක
└── session/            — login session (gitignore කරලා තියෙන්නේ — share කරන්න එපා!)
```

## 8. MongoDB (optional)

Bot එක වැඩ කරන්නේ `settings.json` එකෙන් — MongoDB නැතුවත් වැඩ කරනවා. MongoDB connect කළොත් settings online save වෙනවා, redeploy කරත් / host මාරු කරත් settings නැති වෙන්නේ නැහැ.

- Free Atlas cluster එක: `malith-md` (Singapore, M0 free tier)
- Connection string එක host එකේ `MONGODB_URI` environment variable එකට දාන්න — code එකේ / GitHub එකේ දාන්න එපා.
- `MONGODB_URI` නැත්නම් bot එක සාමාන්‍ය විදියට `settings.json` එකෙන් වැඩ කරනවා.

**Made fresh for Malith Nirmal — කිසිම කෙනෙකුගේ private code එකක් copy කරලා නැහැ.**
