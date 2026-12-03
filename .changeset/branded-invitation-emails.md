---
"emdash": minor
"@emdash-cms/admin": minor
---

Adding members on a shared multi-site admin sends invitation emails when an email provider is active.

- **Add members** sends each person their own email through the email pipeline of the admin host, or, when it has no active provider, of the site on the deployment's main `database` (where Settings → Email is usually set up): one message per address, never one with everyone in it. The results list shows **Sent**, **Added (email sent)** or **Not sent** with the reason. Without an email provider, the dialog keeps the invitation links and the message to send from Gmail or your email app.
- The email uses the admin's branding (`admin.siteName`, `admin.accentColor` and a logo), names who sent it, the role, the organization's sites, the address to sign in with and the expiry date, and has a plain-text part. It is built from tables with inline styles for Gmail, Outlook and Apple Mail in light and dark mode. Users, Invite sends the same email.
- New `admin.emailLogo` option: a PNG, JPEG or GIF logo for emails. Gmail and Outlook don't show SVG, so set it when `admin.logo` is an SVG.
- **Preview email** in Add members shows the message, and **Send me a test** sends the signed-in admin a copy.
- **Resend invitation** under Pending invitations renews an invitation for another 7 days and emails it again.
- An organization sends at most 30 invitation emails a minute and 500 in any 24 hours, and the deployment 1,500 in any 24 hours. Past the per-minute limit, Add members waits and carries on with the list; past a daily limit, people are still added and their email is reported as not sent. Every sent invitation email is recorded in the audit log, without its link.
