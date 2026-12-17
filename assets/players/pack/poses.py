"""The pose library: joint rotations (radians, XYZ Euler in the parent joint's frame).

Joints are unrotated at rest, so axes are the world's at rest: X to the player's left, Y backwards,
Z up. For a left limb hanging down: -X swings it forward, -Y lifts it out to the side, Z twists it.
Write left-side values; `sym` mirrors them to the right (X kept, Y and Z negated).
"""


def sym(**joints):
    out = {}
    for k, v in joints.items():
        out[k] = v
        if k.endswith(".L"):
            x, y, z = v
            out[k[:-2] + ".R"] = (x, -y, -z)
    return out


POSES = {
    "profile-neutral": {
        **sym(**{
            "shoulder.L": (0.06, -0.2, 0.0),
            "elbow.L": (-0.22, 0.0, 0.0),
            "wrist.L": (0.0, 0.0, 0.0),
            "hip.L": (0.0, -0.05, 0.0),
            "knee.L": (0.0, 0.0, 0.0),
            "ankle.L": (0.0, 0.05, 0.0),
        }),
        "head": (0.04, 0.0, 0.0),
    },
    "arms-crossed": {
        # Left forearm in front, right tucked behind it; hands end at the opposite upper arm.
        "shoulder.L": (-0.5, 0.24, -1.0),
        "elbow.L": (-1.3, 0.0, 0.0),
        "wrist.L": (0.0, 0.0, 0.0),
        "shoulder.R": (-0.4, -0.2, 1.05),
        "elbow.R": (-1.36, 0.0, 0.0),
        "wrist.R": (0.0, 0.0, 0.0),
        **sym(**{"hip.L": (0.0, -0.07, 0.0), "ankle.L": (0.0, 0.07, 0.0)}),
        "head": (0.06, 0.0, 0.0),
        "chest": (-0.03, 0.0, 0.0),
    },
}

# Pose names from the contract that this pack version does not ship yet.
PLANNED = [
    "hands-on-hips",
    "ball-under-arm",
    "ball-at-feet",
    "thumbs-up",
    "pointing",
    "celebrate-fist",
    "celebrate-arms-wide",
    "keeper-gloves-clap",
    "presser-seated",
    "walk-out",
]


def apply(ch, name):
    if name not in POSES:
        raise ValueError(f"pose {name!r} is not in asset pack (planned: {name in PLANNED})")
    for joint, rot in POSES[name].items():
        ch.joints[joint].rotation_euler = rot
