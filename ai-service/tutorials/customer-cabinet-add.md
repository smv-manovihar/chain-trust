# Add Medicine Wizard — Operational Manual
**Route:** `/customer/cabinet/add`

This page is a multi-step wizard that allows customers to manually add medications to their virtual cabinet. It handles scheduling, identification, inventory tracking, and medical documentation.

---

## 🎨 Visual Details & Layout

- **Progress Architecture:**
  - **Header:** Displays "Add Medicine" and the current step (Phase 01 to 04).
  - **Progress Bar:** 4 segments that fill as the user advances.
- **Phase 01: Schedule & Reminders**
  - **Reminder List:** Users can add multiple intake times.
  - **Intake Settings:** For each reminder, set Time, Meal Context (Before/After/With Meal), and Frequency (Daily, Weekly, or Interval).
- **Phase 02: Identity**
  - **Form Fields:** Medicine Name, Brand/Company, and Composition (Molecules).
- **Phase 03: Stocks & Dosage**
  - **Inventory Tracking:** Current Quantity (how many you have) and Total Quantity (pack size).
  - **Dosage Info:** Dosage per take and Unit type (pills, ml, etc.).
- **Phase 04: Clinical & Photos**
  - **Metadata:** Expiry Date (Calendar picker) and Doctor's Name.
  - **Assets:** Multi-photo upload for the medicine packaging and a Prescription Selector to link medical proofs.

---

## 🛠️ Behavioral Instructions for the Assistant

| User Intent | Tool Strategy | Notes |
| :--- | :--- | :--- |
| "Add a new medicine" | N/A | Direct the user to the `/customer/cabinet/add` route. |
| "How do I set a morning reminder?" | N/A | Instruct the user to use the "Add Reminder" button in Step 1 and set the time to 08:00 AM. |
| "Can I upload my prescription?" | N/A | Confirm that they can link prescriptions in the final step (Step 4) of the wizard. |

---

## 🧠 Operational Best Practices

- **Manual Entry:** Remind users that medicines added here are "User-Added" and do not carry the same blockchain authenticity guarantee as verified products scanned via QR.
- **Wizard Flow:** If the user is stuck, explain that they must fill in all required fields in the current step before they can click "Next" to advance.
- **Reminders:** Encourage users to set accurate reminders to get the most out of the "Upcoming Doses" dashboard features.
