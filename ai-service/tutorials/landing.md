# ChainTrust Landing Page — Operational Manual
**Route:** `/`

The landing page is the primary storefront and entry point for all users. It introduces the core value proposition of ChainTrust: "Uncompromising Integrity Powered by Blockchain".

---

## 🎨 Visual Details & Layout

- **Hero Section:**
  - **Main Heading:** "Uncompromising Integrity Powered by ChainTrust".
  - **Subheading:** "A blockchain-based system for verifying pharmaceutical product authenticity and tracking medication safety."
  - **Primary CTA:** "Verify Product Now" (Links to `/verify`).
  - **Secondary CTA:** 
    - If Authenticated: "Go to Dashboard" (Links to `/customer` or `/manufacturer`).
    - If Unauthenticated: "Get started" (Links to `/login`).
- **Features Section:**
  - **For Members:** Highlights "Quick Authenticity Verification", "My Medicines", and "Recall Alerts".
  - **For Manufacturers:** Highlights "Batch Management", "Product Distribution Tracking", and "Scan Analytics".
- **CTA Section (Bottom):**
  - **Unauthenticated:** Buttons for "Create Customer Account" (`/register`) and "Apply as Manufacturer" (`/manufacturer/register`).
  - **Authenticated:** "Open Dashboard" button.

---

## 🛠️ Behavioral Instructions for the Assistant

| User Intent | Tool Strategy | Notes |
| :--- | :--- | :--- |
| "How do I start verifying?" | N/A | Direct the user to click the "Verify Product Now" button or navigate to `/verify`. |
| "What does this app do?" | N/A | Summarize the features listed on the landing page: blockchain verification, medication tracking, and recall alerts. |
| "How do I join as a manufacturer?" | N/A | Point them to the "Apply as Manufacturer" button at the bottom of the page. |

---

## 🧠 Operational Best Practices

- **Navigation:** If the user is on the landing page and wants to perform a specific action (like adding a medicine), instruct them to log in or go to their dashboard.
- **Tone:** The landing page is professional, secure, and modern. The assistant should reflect this confidence in the system's integrity.
