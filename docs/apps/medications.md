# Medications

Medications 1.0.0 keeps a pillbox, schedules and an intake diary for each Apps Hub profile. The desktop window and the public web page use the same profile and records. It organizes what you enter and gives no medical advice.

## Getting started

Install Medications from Health & Fitness and sign in to Apps Hub. For phone access, enable its public page in Apps Hub and open `/pub/medications/` on your server. A profile can keep up to 100 active medications and supplements.

Add an item with its name, strength as printed on the label, form, amount per intake, unit, icon and color. A schedule can be daily, on chosen weekdays, every few days, weeks or months, every few hours, once, or as needed. One item can have several schedules. Optional purchase reminders repeat on their own schedule.

## Pillbox, history and statistics

The pillbox groups the intakes of a day into morning, afternoon, evening and night. Open an intake to record it as taken or skipped, or to clear its status. As-needed items are recorded when you take them. Editing an item replaces its future unrecorded intakes and keeps the recorded history; archiving it also keeps the history. History and statistics cover the last 7, 30 or 90 days.

## Reminders

Due intakes and purchases appear as private cards in Apps Hub Community, visible only to their profile, with buttons to record or skip them. Intake cards expire after 24 hours; purchase cards stay until handled. Intake reminders can also arrive as push notifications when Apps Hub notifications are enabled. When a dose is recorded or skipped, in the app or from its Community card, its bell notification is marked read automatically (Core 1.38.0 or later).

## Health

Sharing with Health is off by default and is switched on by each profile in the app's Settings tab. Health then shows the active items and the intake counts for the last 30 days. Health needs version 1.4.1 or later, and the App API of Medications must be enabled in Apps Hub → Settings → App APIs.

## Premium and mvmAI

With Premium and mvmAI, the medication form can be filled from a label text or photo and reviewed before saving. The schedule is always entered by you. Each request is charged through the credit features declared in the manifest and refunded if it fails. The server owner controls the assistant, photos and public page options in the app settings.

With the App APIs of both apps enabled, the mvmAI chat can list medications and intakes, record an intake and add a daily medication after confirmation.

## Availability

Requires mvmOS Core 1.37.0 or later. The Premium module is distributed separately from the public app archive.
