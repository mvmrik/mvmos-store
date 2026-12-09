"""Scoped Health summary and optional tools for mvmAI."""

import sys

INTERNAL_ONLY = {"health_summary"}


def _app():
    return sys.modules["app_public_medications"]


def _ai():
    premium = _app()._premium()
    if not premium:
        raise ValueError("AI is unavailable")
    return premium


def health_summary(user_id: str, timezone: str = "UTC", days: int = 30):
    """Return a summary only when the profile explicitly links Health."""
    return _app()._health_summary(user_id, timezone, max(1, min(90, days)))


def get_medications(user_id: str):
    """List the user's own medication and supplement definitions and schedules."""
    return _ai().get_medications(user_id)


def get_intakes(user_id: str, day: str, timezone: str = "UTC"):
    """Read the user's intake diary for a YYYY-MM-DD day in the named IANA time zone."""
    return _ai().get_intakes(user_id, day, timezone)


def record_intake(user_id: str, intake_id: str, status: str):
    """Record an existing scheduled intake as taken or skipped after the person confirms it."""
    return _ai().record_intake(user_id, intake_id, status)


def add_daily_medication(user_id: str, name: str, amount: float, unit: str, form: str,
                         start_date: str, first_time: str, second_time: str = "",
                         third_time: str = "", fourth_time: str = "", end_date: str = "",
                         strength: str = "", color: str = "mint", icon: str = "",
                         notes: str = "", lang: str = ""):
    """Create a medication or supplement with a daily schedule after user review.
    Ask for the amount and unit per intake, or the times, if the person has not specified them.
    Use only the person's requested schedule. Never infer or recommend a dose from a label or photo.
    Dates are YYYY-MM-DD (end_date is inclusive). Specify up to four HH:MM times in the system time zone.
    Transcribe the name and printed strength only if legible or provided.
    Form and icon accept tablet, capsule, liquid, drops, powder, sachet, spray, injection, patch,
    cream, inhaler, other. Use other when the form is unknown. An empty icon follows the form.
    Unit accepts tablet, capsule, ml, l, mg, mcg, g, iu, drop, sachet, spray, dose, patch, puff, unit.
    For color choose a pillbox swatch (mint, iris, rose, sky, amber, slate), matching an explicitly
    requested or visibly recognizable color where possible. If only the packaging is shown,
    do not claim the medication looks like it.
    """
    times = [first_time, *(value for value in (second_time, third_time, fourth_time) if value)]
    return _ai().add_daily_medication(
        user_id, name=name, amount=amount, unit=unit, form=form, start_date=start_date,
        times=times, end_date=end_date, strength=strength, color=color, icon=icon,
        notes=notes, lang=lang,
    )


def _confirmation_options(user_id: str, method: str, field: str, value, lang: str):
    if method == "add_daily_medication":
        return _ai().confirmation_options(field, lang)
