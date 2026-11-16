"""Static reference data: specialties, visit types, clinics and providers."""

SPECIALTIES = ["family medicine", "pediatrics", "dermatology", "cardiology"]

VISIT_TYPES: dict[str, str] = {
    "annual_physical": "family medicine",
    "sick_visit": "family medicine",
    "follow_up": "family medicine",
    "well_child": "pediatrics",
    "pediatric_sick_visit": "pediatrics",
    "skin_check": "dermatology",
    "dermatology_consult": "dermatology",
    "cardiology_consult": "cardiology",
    "cardiology_follow_up": "cardiology",
}

CLINICS = [
    {
        "name": "Lakeshore North",
        "address": "4100 N Harbor Point Dr, Chicago, IL 60613",
        "phone": "+13125550140",
    },
    {
        "name": "Lakeshore Downtown",
        "address": "220 W Lakeshore Plaza, Suite 400, Chicago, IL 60601",
        "phone": "+13125550141",
    },
    {
        "name": "Lakeshore West",
        "address": "7800 W Prairie Ridge Rd, Chicago, IL 60634",
        "phone": "+13125550142",
    },
]
CLINIC_HOURS = "Monday to Friday, 8 AM to 5 PM"

# (first, last, specialty, clinic name)
PROVIDERS = [
    ("Anika", "X", "family medicine", "Lakeshore North"),
    ("Samuel", "Reyes", "family medicine", "Lakeshore Downtown"),
    ("Grace", "Kim", "family medicine", "Lakeshore West"),
    ("Daniel", "Okafor", "family medicine", "Lakeshore North"),
    ("Laura", "Chen", "pediatrics", "Lakeshore North"),
    ("Marcus", "Hill", "pediatrics", "Lakeshore West"),
    ("Priya", "Shah", "dermatology", "Lakeshore Downtown"),
    ("Elena", "Rossi", "dermatology", "Lakeshore West"),
    ("Thomas", "Nguyen", "cardiology", "Lakeshore Downtown"),
    ("Hannah", "Brooks", "cardiology", "Lakeshore North"),
]


def normalize_key(value: str) -> str:
    return value.strip().lower().replace("-", "_").replace(" ", "_")


def specialty_for(visit_type: str) -> str | None:
    """Map a visit type (or a specialty name) to a specialty."""
    key = normalize_key(visit_type)
    if key in VISIT_TYPES:
        return VISIT_TYPES[key]
    for s in SPECIALTIES:
        if key == normalize_key(s):
            return s
    return None


def visit_types_for(specialty: str) -> list[str]:
    return [vt for vt, s in VISIT_TYPES.items() if s == specialty]


def normalize_phone(raw: str) -> str:
    digits = "".join(ch for ch in raw if ch.isdigit())
    if len(digits) == 10:
        digits = "1" + digits
    return "+" + digits


# Visit-type rules for the agent: (minutes, short prep note). Slots are 20 minutes; longer
# visits are described to patients but not enforced by the slot grid.
VISIT_RULES: dict[str, tuple[int, str]] = {
    "annual_physical": (
        40,
        "Bring your medication list. Fasting is not needed unless we call you.",
    ),
    "sick_visit": (20, "Bring a list of your symptoms and when they started."),
    "follow_up": (20, "Bring any home readings or notes since your last visit."),
    "well_child": (30, "Bring your child's immunization record."),
    "pediatric_sick_visit": (20, "Bring a list of symptoms and any fever readings."),
    "skin_check": (30, "Skip makeup and nail polish so the doctor can see your skin."),
    "dermatology_consult": (30, "Bring a list of skin products you use."),
    "cardiology_consult": (45, "Bring recent test results and your medication list."),
    "cardiology_follow_up": (30, "Bring your home blood pressure readings."),
}

CLINIC_PARKING = {
    "Lakeshore North": "Free lot behind the building, with accessible spaces by the main door.",
    "Lakeshore Downtown": "Validated parking in the Plaza garage, ask the front desk for a ticket.",
    "Lakeshore West": "Free surface lot on the east side, plenty of spaces.",
}

INSURANCE_PLANS = [
    "Blue Harbor PPO",
    "Midwest Health Choice HMO",
    "Prairie Mutual Select",
    "Lakefront Advantage PPO",
]
