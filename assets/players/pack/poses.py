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
            "shoulder.L": (0.06, -0.24, 0.0),
            "elbow.L": (-0.28, 0.0, 0.12),
            "wrist.L": (0.0, 0.0, 0.0),
            "hip.L": (0.0, -0.17, 0.0),
            "knee.L": (0.0, 0.0, 0.0),
            "ankle.L": (0.0, 0.17, 0.0),
        }),
        "head": (0.04, 0.0, 0.0),
    },
    "arms-crossed": {
        # Upper arms forward, forearms twisted across in front of the chest: left over right.
        "shoulder.L": (-1.0, 0.0, -0.5),
        "elbow.L": (-0.85, 0.0, -0.95),
        "wrist.L": (0.0, 0.0, 0.0),
        "shoulder.R": (-0.9, 0.0, 0.5),
        "elbow.R": (-0.95, 0.0, 0.95),
        "wrist.R": (0.0, 0.0, 0.0),
        **sym(**{"hip.L": (0.0, -0.07, 0.0), "ankle.L": (0.0, 0.07, 0.0)}),
        "head": (0.14, 0.0, 0.0),
        "chest": (-0.1, 0.0, 0.0),
        "spine": (-0.04, 0.0, 0.0),
    },

}

# The base mesh's arms are longer than the code-built body's, so some poses need their own arm angles.
BASE_POSES = {
    # Forearms staggered (left over right, left lower) so it reads as folded arms, not clasped hands.
    "arms-crossed": {
        "shoulder.L": (-0.24, -0.45, -1.35),
        "elbow.L": (-1.4, 0.0, 0.15),
        "wrist.L": (0.0, 0.0, -0.2),
        "shoulder.R": (-0.34, 0.5, 1.4),
        "elbow.R": (-1.6, 0.0, -0.15),
        "wrist.R": (0.0, 0.0, 0.2),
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
    if hasattr(ch, "pose"):  # base-mesh characters convert the rotations onto their rig
        ch.pose({**POSES[name], **BASE_POSES.get(name, {})})
        return
    for j in ch.joints.values():  # back to the I-pose first: poses are absolute
        j.rotation_euler = (0.0, 0.0, 0.0)
    for joint, rot in POSES[name].items():
        ch.joints[joint].rotation_euler = rot
    ch.finish()
