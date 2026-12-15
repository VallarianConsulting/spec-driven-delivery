# Mobile app question pack

Extra questions for mobile-app projects, and what each is for. Select this pack
when the target repo is a mobile app; the product owner can override.

## Questions

- **mobile-platforms**: Which platforms and minimum OS versions must it support?
  - why: it sets the test matrix and the release cadence
- **mobile-offline**: Does it work offline, and how does it sync when back online?
  - why: offline plus sync is usually the hardest part of a mobile build
- **mobile-notifications**: Does it send push notifications, and from where are they triggered?
  - why: push touches APNs/FCM and backend scheduling
- **mobile-store**: Does it ship through the app stores, and what review constraints apply?
  - why: store review gates every release and shapes the rollout plan