# Shopify app question pack

Extra questions for Shopify-app projects, and what each is for. Select this pack
when the target repo is a Shopify app; the product owner can override.

## Questions

- **shopify-billing**: Does the app use Shopify Billing (recurring charges), and which plan tiers exist?
  - why: billing shapes the data model, the webhooks to handle, and the failure modes
- **shopify-extensions**: Does it embed Admin, Checkout, or Customer Account UI extensions?
  - why: it determines where auth, scopes, and rendering live
- **shopify-themes**: Does it modify the storefront theme, or run headless?
  - why: theme changes affect how the app deploys and rolls back
- **shopify-webhooks**: Which Shopify webhooks does it consume, and what retry or ordering expectations apply?
  - why: webhook handling is a common source of data races and duplicate work