"""What this pack version supports, for the contract check (scripts/players.ts check)."""
from . import poses
from .character import HAIR, SKIN
from .scene import SHOTS

HAIRSTYLES = [
    "shaved", "buzz", "crop", "fade", "quiff", "spiky", "curly-top", "afro", "twists", "locs",
    "cornrows", "man-bun", "pixie", "bob", "ponytail", "high-ponytail", "bun", "braids", "long-tied",
]
FACIAL_HAIR = ["none", "stubble", "moustache", "goatee", "short-beard", "full-beard"]
ACCESSORIES = ["none", "headband", "alice-band", "sports-glasses", "ear-stud", "wristbands"]
MARKS = ["none", "freckles", "brow-slit", "cheek-scar", "sleeve-tattoo", "beauty-mark"]
KIT_PATTERNS = ["plain", "stripes", "hoops", "sash", "halves", "pinstripe"]
BACKGROUNDS = ["transparent", "studio", "pitch"]
FACE_KEYS = [
    "faceLength", "jawWidth", "chinLength", "cheekbones", "browHeight", "browAngle", "eyeSize",
    "eyeSpacing", "eyeTilt", "noseWidth", "noseLength", "noseBridge", "mouthWidth", "lipFullness", "earSize",
]
BUILD_KEYS = ["height", "shoulders", "mass", "legLength"]


def supported():
    return {
        "bodies": ["male", "female"],
        "skinTones": sorted(SKIN),
        "hairColors": sorted(HAIR),
        "hairstyles": HAIRSTYLES,
        "facialHair": FACIAL_HAIR,
        "accessories": ACCESSORIES,
        "marks": MARKS,
        "faceKeys": FACE_KEYS,
        "buildKeys": BUILD_KEYS,
        "kitPatterns": KIT_PATTERNS,
        "poses": sorted(poses.POSES),
        "shots": sorted(SHOTS),
        "backgrounds": BACKGROUNDS,
    }


def check(spec):
    a = spec["appearance"]
    s = supported()
    problems = []
    for field, value, allowed in (
        ("body", a["body"], s["bodies"]),
        ("skin", a["skin"], s["skinTones"]),
        ("hair.color", a["hair"]["color"], s["hairColors"]),
        ("hair.style", a["hair"]["style"], s["hairstyles"]),
        ("facialHair", a["facialHair"], s["facialHair"]),
        ("accessory", a["accessory"], s["accessories"]),
        ("mark", a["mark"], s["marks"]),
        ("kit.pattern", spec["kit"]["pattern"], s["kitPatterns"]),
        ("pose", spec["pose"], s["poses"]),
        ("shot", spec["shot"], s["shots"]),
        ("background", spec.get("background", "transparent"), s["backgrounds"]),
    ):
        if value not in allowed:
            problems.append(f"{field}={value!r}")
    if problems:
        raise ValueError("unsupported by this asset pack: " + ", ".join(problems))
