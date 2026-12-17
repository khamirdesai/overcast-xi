"""Verified DDA sports complex reference coordinates, rules metadata, and station IDs."""

from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

EARTH_RADIUS_KM = 6371.0

DISTANCE_GATE_KM = 3.0
RUNNER_UP_DELTA_KM = 0.25
FRESHNESS_GATE_MIN = 120
DEFAULT_PUBLICATION_DELAY_MIN = 60

DEFAULT_INCUMBENT_GROUND = "pitampura"
DEFAULT_INCUMBENT_HOUR = 11
CANDIDATE_START_HOURS = (11, 12, 13)

# Primary core 4 stations + 4 nearby NW Delhi neighbors for Model E spatial ablation
CORE_STATION_IDS = (
    "site_1434",  # Wazirpur, Delhi - DPCC
    "site_1420",  # Ashok Vihar, Delhi - DPCC
    "site_1430",  # Rohini, Delhi - DPCC
    "site_125",   # Punjabi Bagh, Delhi - DPCC
)

NEIGHBOR_STATION_IDS = (
    "site_1423",  # Jahangirpuri, Delhi - DPCC
    "site_113",   # Shadipur, Delhi - CPCB
    "site_105",   # North Campus, DU, Delhi - IITM
    "site_1561",  # Mundka, Delhi - DPCC
)

ALL_PILOT_STATION_IDS = CORE_STATION_IDS + NEIGHBOR_STATION_IDS

MAPPING_VERSION = "v1-2024-xkdr-cpcb"
POLICY_VERSION = "v1-calibrated-2024"
SCHEMA_VERSION = "1.0.0"


@dataclass(frozen=True)
class VenueSpec:
    venue_id: str
    name: str
    hindi_name: str
    latitude: float
    longitude: float
    dda_source_url: str
    published_window_note: str
    excluded_weekdays: tuple[int, ...]  # 0=Monday ... 6=Sunday
    operational_allowed_hours: tuple[int, ...]  # candidate 1h starts inside narrower published block


# Coordinates from DDA sports facilities list; rules are dated references, NOT live bookings.
VENUES: tuple[VenueSpec, ...] = (
    VenueSpec(
        venue_id="pitampura",
        name="Pitampura Sports Complex",
        hindi_name="पीतमपुरा खेल परिसर",
        latitude=28.697242,
        longitude=77.149350,
        dda_source_url="https://dda.gov.in/sites/default/files/2023-08/rashtriya_swabhimaan_khel_parisar_rules_regulations_pagenumber.pdf#page=32",
        published_window_note=(
            "Dated DDA rules: turf 09:00-15:00 in detailed section, general nets 09:00-16:00; "
            "Monday excluded. Narrower 09:00-15:00 used pending user confirmation."
        ),
        excluded_weekdays=(0,),
        operational_allowed_hours=(11, 12, 13),
    ),
    VenueSpec(
        venue_id="rohini_s14",
        name="Rohini Sector 14 Sports Complex",
        hindi_name="रोहिणी सेक्टर 14 खेल परिसर",
        latitude=28.710689,
        longitude=77.129500,
        dda_source_url="https://dda.gov.in/sites/default/files/Rules-and-Regulations-rohini.pdf#page=33",
        published_window_note=(
            "Dated DDA rules: turf practice 11:00-14:00, Monday excluded. "
            "Membership and fee rules apply; does not establish live booking."
        ),
        excluded_weekdays=(0,),
        operational_allowed_hours=(11, 12, 13),
    ),
    VenueSpec(
        venue_id="ashok_vihar_mdcsc",
        name="Major Dhyan Chand Sports Complex, Ashok Vihar",
        hindi_name="मेजर ध्यानचंद खेल परिसर, अशोक विहार",
        latitude=28.683828,
        longitude=77.166950,
        dda_source_url="https://dda.gov.in/sites/default/files/Amended_Brochure_MDCSC_03_December_2021.pdf#page=18",
        published_window_note=(
            "Dated DDA rules: 3-hour turf block between 09:00 and 16:00, Wednesday exception, "
            "advance hire and reconfirmation required."
        ),
        excluded_weekdays=(2,),
        operational_allowed_hours=(11, 12, 13),
    ),
)

VENUES_BY_ID: dict[str, VenueSpec] = {v.venue_id: v for v in VENUES}


def haversine_km(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Great-circle distance in km using Earth radius 6,371 km."""
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dp = math.radians(lat2 - lat1)
    dl = math.radians(lon2 - lon1)
    a = math.sin(dp / 2.0) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2.0) ** 2
    return 2.0 * EARTH_RADIUS_KM * math.asin(math.sqrt(a))


def initial_bearing_deg(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Forward azimuth in degrees [0, 360) from point 1 to point 2."""
    p1 = math.radians(lat1)
    p2 = math.radians(lat2)
    dl = math.radians(lon2 - lon1)
    y = math.sin(dl) * math.cos(p2)
    x = math.cos(p1) * math.sin(p2) - math.sin(p1) * math.cos(p2) * math.cos(dl)
    return (math.degrees(math.atan2(y, x)) + 360.0) % 360.0


def venue_metadata_dict(v: VenueSpec) -> dict[str, Any]:
    return {
        "venueId": v.venue_id,
        "name": v.name,
        "hindiName": v.hindi_name,
        "latitude": v.latitude,
        "longitude": v.longitude,
        "ddaSourceUrl": v.dda_source_url,
        "publishedWindowNote": v.published_window_note,
        "excludedWeekdays": list(v.excluded_weekdays),
        "operationalAllowedHours": list(v.operational_allowed_hours),
    }
