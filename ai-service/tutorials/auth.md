# Authentication & Access Control — Operational Manual
**Routes:** `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`

These routes handle the secure entry and lifecycle of user accounts on the ChainTrust platform.

---

## 🎨 Visual Details & Layout

- **Login Page (`/login`):**
  - **Email & Password:** Standard credential entry.
  - **Social Auth:** "Continue with Google" option.
  - **Account Links:** Links to "Register" and "Forgot Password".
- **Register Page (`/register`):**
  - **Customer Sign-up:** Default registration for consumers.
  - **Manufacturer Application:** Links to a separate multi-step application form for verified companies.
- **Verification (`/verify-email`):**
  - A simple page that processes email tokens to activate accounts.
- **Recovery (`/forgot-password`):**
  - Triggers a secure reset link to be sent to the user's email.

---

## 🛠️ Behavioral Instructions for the Assistant

| User Intent | Tool Strategy | Notes |
| :--- | :--- | :--- |
| "I can't log in" | N/A | Advise them to use the "Forgot Password" link or check their email for a verification link. |
| "Can I sign up with Google?" | N/A | Confirm that Google social login is supported via the button on the Login page. |
| "I'm a manufacturer, how do I join?" | N/A | Direct them to the "Apply as Manufacturer" link on the Registration page. |

---

## 🧠 Operational Best Practices

- **Security First:** Never ask for or attempt to handle passwords through the chat interface. Always direct the user to the secure forms provided in the UI.
- **Account Verification:** If a user reports they can't access features, ask if they have verified their email address.
