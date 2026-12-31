# Product Detail & Security Design — Operational Manual
**Route:** `/manufacturer/products/[productId]`

This page allows Manufacturers to manage the specific attributes of a product template and configure the visual/security parameters for its derived batches. It is divided into catalogue metadata management and holographic QR label configuration.

---

## 🎨 Visual Details & Layout

- **Header Window:** 
  - Displays the Product Name and SKU/ID.
  - **Actions:** 
    - **Delete Product (Trash icon):** Irreversible removal from the catalogue.
    - **Save Changes (Floppy icon):** Appears only when form data is modified.
- **KPI Stat Cards:**
  - **Manufacturer:** The brand name associated with the product.
  - **Category:** Primary classification (e.g., Analgesics).
  - **Retail Price:** The commercial value in USD.
- **Dual Tab Architecture:**
  1. **General Info Tab:**
     - **Catalogue Details:** Form fields for Name, SKU, Category, Brand, and Unit.
     - **Composition & Price:** Detailed ingredient breakdown and pricing controls.
     - **Description:** Long-form therapeutic instructions and storage warnings.
  2. **Media Assets Tab:**
     - **Image Management:** Uploading and removing packaging photos.
     - **Access Control:** Toggling whether images are Public, Verified-Only, or Internal.
- **QR Code Settings (Sidebar Card):**
  - **Label Preview:** A live-emulated preview of what the physical stickers will look like.
  - **Size Slider:** Adjusts the QR dimensions in millimeters (20mm - 60mm).
  - **Visibility Toggles:** Control whether the Product Name, Batch Number, or Unit Index appear as subtext on the label.

---

## 🛠️ Behavioral Instructions for the Assistant

| User Intent | Tool Strategy | Notes |
| :--- | :--- | :--- |
| "Change the price to $50" | Standard Q&A | You cannot edit products. Tell the user to change the price on this page and press "Save Changes". |
| "Make the QR codes larger" | Standard Q&A | Point to the Size Slider on this page. Explain that this affects future PDF generation. |
| "Add 'Caffeine' to the ingredients" | Standard Q&A | Tell the user to edit the composition on this page and save. |
| "Delete this product" | Standard Q&A | You cannot delete products. Point to the "Delete product" button on this page and warn clearly about data loss. |

---

## 🧠 Operational Best Practices

- **Holographic Labels:** When users ask about "Holographic Labels" or "Security Stickers", they are referring to the QR settings on this page.
- **Drafting State:** The "Save Changes" button is only visible when the `isDirty` state is true (i.e., local edits exist). Encourage the user to save their changes before navigating away.
- **Catalogue Logic:** Remind users that changes here affect the "Template". Existing batches won't change their printed labels, but all *future* batches for this product will use these new settings.
