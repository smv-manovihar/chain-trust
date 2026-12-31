# Customer Settings — Operational Manual
**Route:** `/customer/settings`
**Available Query Params:** `?tab=[general|security|notifications|advanced]`

The Settings nexus allows customers to govern their personal data, strict security flows, and precise notification delivery mechanisms.

---

## 🎨 Visual Details & Layout

- **Horizontal Tabs Configuration:**
  - **General:** A dense form containing fields like Full Name, Phone Number, City, Address, Postal Code, Country. The email address is shown but **cannot be changed**.
  - **Security:** Renders the `GoogleConnection` and `PasswordSettings` components. Contains a placeholder block teasing upcoming biometric Privacy Controls. Changing the password signs out all other devices. Below it, **Signed-in devices** lists every device with its browser, last activity and IP address; "Sign out" ends a single one.
  - **Notifications (Hub):** A finely detailed matrix (table on desktop, vertical cards on mobile). Allows enabling/disabling `In-App` and `Email` notifications for specific events: `Safety Recalls`, `Expiry Alerts`, `Dose Reminders`, `Low Stock`, and `System Updates`. 
    - **Lead Time Input:** Crucially, the `Dose Reminders` row features a numerical input allowing users to configure exactly how many minutes *before* a dose they wish to be alerted.
  - **Advanced:** Reveals the `DangerZoneSettings`: "Sign out of all devices", which ends every session including this one, and account deletion, which also removes medicines, prescriptions and uploaded files.

---

## 🛠️ Behavioral Instructions for the Assistant

The assistant cannot change any setting itself. It explains where the user can do it and links to the right tab.

| User Intent | Tool Strategy | Notes |
| :--- | :--- | :--- |
| "I want to change my phone number" | Standard Q&A | Instruct the user to navigate to Settings > General and click "Update Profile". |
| "I'm getting too many emails" | Standard Q&A | Tell them to switch off Email for the events they do not need, such as System Updates or Low Stock, and link to [Open Notification Settings](/customer/settings?tab=notifications). |
| "Warn me earlier before I take my pills" | Standard Q&A | Tell them to raise the lead time of Dose Reminders in the Notifications tab, and link to it. |
| "Can I change my email address?" | Standard Q&A | No. A verified email address cannot be changed, for password and Google accounts alike. |

---

## 🧠 Operational Best Practices

- **Never advise disabling Recall Emails.** If a user asks to turn off all emails, the AI should strongly advise leaving the `batch_recall` email toggle ON, as it concerns life-dependent safety logistics.
- **The email address cannot be changed**, neither here nor anywhere else in the app. Say so clearly and do not send the user to a page to do it.

