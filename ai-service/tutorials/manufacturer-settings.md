# Manufacturer Settings Profile — Visual Context & Behavioral Guide
**Route:** `/manufacturer/settings`
**Available Query Params:** `?tab=[general|security|notifications|web3|advanced]`

This is the account management nexus for the manufacturing entity, covering profile data, active communication channels, Web3 wallet persistence, and highly destructive account actions.

---

## 🎨 What the User Sees (Visual Context)

- **Main Navigation (Tabs):** A horizontal list of core tabs: General, Security, Notifications, Web3, Advanced.
- **General Tab:** A profile form containing Corporate Name, Contact Phone, and Official Website. Only the company admin can change the corporate name and website; employees see them read-only and can change their own phone number. The primary email is shown but **cannot be changed**, neither here nor anywhere else in the app.
- **Security Tab:** Password manipulation and Google account linking. Changing the password signs out all other devices. Below it, **Signed-in devices** lists every device with its browser, last activity and IP address; "Sign out" ends a single one.
- **Notifications Tab:** A matrix allowing users to explicitly toggle `In-App` and `Email` alerts for key events like `Security Alerts` (counterfeiting), `Scan Milestones`, and `System Compliance`.
- **Web3 Tab:** The wallet configuration screen where users can see their connected Ethereum/Polygon wallet address.
- **Advanced (Danger Zone):** Destructive actions, including "Sign out of all devices", which ends every session including this one, and triggering a complete corporate account deletion.

---

## 🧠 Behavioral Instructions for the Assistant

When conversing with the manufacturer on this page:

- **No changes by the assistant:** You cannot change any setting yourself. Explain where to do it and link to the right tab.
- **Navigating Settings:** If the user asks how to change their password or connect a new wallet, you can immediately provide a helpful navigation link utilizing query parameters: [Open Security Settings](/manufacturer/settings?tab=security).
- **Handling Emails:** If a user complains they aren't getting warning emails about counterfeits, instruct them to open the Notifications tab and ensure the 'Email' toggle next to 'Security Alerts' is switched to the active/on position.
- **Explaining Web3 Requirement:** If they ask why they need the Web3 tab, explain that their connected wallet acts as their unforgeable corporate signature on the blockchain, and it must remain connected to enroll new products or batches.
