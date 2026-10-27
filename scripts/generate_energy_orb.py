import numpy as np
from PIL import Image
import os

def render_frame(t_norm, width=512, height=512):
    y, x = np.mgrid[-1.25:1.25:complex(0, height), -1.25:1.25:complex(0, width)]
    r = np.sqrt(x*x + y*y)
    theta = np.arctan2(y, x)

    # Periodic time angles for 100% seamless looping
    w_t = 2.0 * np.pi * t_norm
    cos_t = np.cos(w_t)
    sin_t = np.sin(w_t)
    cos_2t = np.cos(2.0 * w_t)
    sin_2t = np.sin(2.0 * w_t)

    # Base sphere radius
    R0 = 0.80
    
    # Fluid dynamic surface tension ripples (smooth, elegant, water-rippling vibration)
    # Frequencies 2, 3, 5, 7 with periodic phase offsets
    wave_outer = (
        0.016 * np.sin(2.0 * theta + 0.8 * sin_t) +
        0.012 * np.cos(3.0 * theta - 0.7 * cos_t) +
        0.008 * np.sin(5.0 * theta + 1.1 * cos_2t) +
        0.005 * np.cos(7.0 * theta - 0.9 * sin_2t)
    )
    R_outer = R0 + wave_outer

    # Secondary trailing outer filament on the lower-left (exact double-rim feature from reference)
    # Notice in the reference: on the lower-left (theta ~ -2.4 to -1.0) there is an outer trailing ripple
    double_rim_mask = np.clip((np.sin(theta + 1.8 + 0.3 * sin_t) + 0.3) / 0.8, 0.0, 1.0) ** 1.5
    R_trailing = R_outer + 0.042 * double_rim_mask + 0.008 * np.sin(4.0 * theta + cos_t)
    dist_trailing = np.abs(r - R_trailing)
    trailing_filament = np.exp(-((dist_trailing / 0.009) ** 2)) * 1.8 * double_rim_mask

    # Primary outer rim distance
    dist_rim = np.abs(r - R_outer)

    # Ultra-crisp neon-green plasma edge
    rim_fine = np.exp(-((dist_rim / 0.008) ** 2)) * 2.2
    rim_core = np.exp(-((dist_rim / 0.018) ** 2)) * 1.4
    rim_halo = np.exp(-((dist_rim / 0.055) ** 2)) * 0.6

    # Emerald luminous bloom outside the orb (fading softly into pure black)
    outside = np.maximum(0.0, r - R_outer)
    bloom = (
        np.exp(-((outside / 0.065) ** 2)) * 0.65 +
        np.exp(-((outside / 0.16) ** 2)) * 0.30 +
        np.exp(-((outside / 0.38) ** 2)) * 0.10
    )

    # Dynamic 3D Liquid Swirling Texture (glassy water caustics & organic liquid ripples)
    # The liquid ripples occupy the shell between r ~ 0.52 and R_outer
    # Thicker, swirling fluid on the upper-left (theta in [1.2, 2.8])
    fluid_thickness = 0.58 - 0.12 * np.clip(np.sin(theta - 2.0), 0.0, 1.0)
    in_liquid_shell = np.clip((r - fluid_thickness) / 0.10, 0.0, 1.0) * np.clip((R_outer - r) / 0.05, 0.0, 1.0)

    # Rotational domain warping for liquid fluid flow
    flow_angle = theta + 0.6 * (R_outer - r) + 0.25 * sin_t
    flow_rad = r + 0.04 * np.sin(4.0 * theta + cos_t)

    # 3 harmonic caustic octaves with tangent-following water ripples
    c1 = np.sin(6.0 * flow_angle + 10.0 * flow_rad + 1.4 * sin_t)
    c2 = np.cos(9.0 * flow_angle - 14.0 * flow_rad - 1.1 * cos_t)
    c3 = np.sin(15.0 * flow_angle + 8.0 * flow_rad + 1.6 * cos_2t)
    c4 = np.cos(3.0 * flow_angle + 20.0 * (R_outer - r) + 1.2 * sin_2t)

    caustic_mix = 0.45 * c1 + 0.30 * c2 + 0.15 * c3 + 0.10 * c4
    caustic_sharp = np.clip(caustic_mix * 0.5 + 0.5, 0.0, 1.0) ** 2.8

    # Specific upper-left liquid swirls (vortex ripples)
    vortex_weight = np.clip(np.sin(theta - 1.8), 0.0, 1.0) ** 2.0
    vortex_stream = np.sin(12.0 * (R_outer - r) + 3.0 * flow_angle + 1.5 * sin_t)
    vortex_caustic = (np.clip(vortex_stream * 0.5 + 0.5, 0.0, 1.0) ** 2.4) * vortex_weight * 1.5

    # Combine liquid textures inside the shell
    liquid_texture = in_liquid_shell * (caustic_sharp * 1.4 + vortex_caustic)

    # Localized bright mint & specular highlights (exact match to reference glints)
    # Glint 1: Top crescent rim highlight (theta ~ 1.5 rad / 85 deg)
    glint1_dir = np.cos(theta - 1.48 - 0.12 * sin_t)
    glint1 = (np.clip(glint1_dir, 0.0, 1.0) ** 10.0) * np.exp(-((dist_rim / 0.010) ** 2)) * 3.4

    # Glint 2: Lower-right crescent rim highlight (theta ~ -0.7 rad / -40 deg)
    glint2_dir = np.cos(theta + 0.72 + 0.15 * cos_t)
    glint2 = (np.clip(glint2_dir, 0.0, 1.0) ** 7.0) * np.exp(-((dist_rim / 0.012) ** 2)) * 2.8

    # Glint 3: Left liquid ripple crest (theta ~ 2.6 rad)
    glint3_dir = np.cos(theta - 2.55 + 0.20 * sin_2t)
    glint3 = (np.clip(glint3_dir, 0.0, 1.0) ** 8.0) * np.exp(-((dist_rim / 0.011) ** 2)) * 2.2

    # Glint 4: Bottom inner crescent edge
    glint4_dir = np.cos(theta + 1.70 - 0.15 * cos_2t)
    glint4 = (np.clip(glint4_dir, 0.0, 1.0) ** 8.0) * np.exp(-((dist_rim / 0.010) ** 2)) * 1.8

    all_glints = glint1 + glint2 + glint3 + glint4

    # Dark center core: strictly zero below r < 0.46
    void_attenuation = np.clip((r - 0.46) / 0.12, 0.0, 1.0) ** 2.5

    # Separate emission layers:
    # 1. Emerald green: bloom and ambient liquid body
    l_emerald = (bloom * 0.95 + 
                 rim_halo * 0.90 * void_attenuation + 
                 liquid_texture * 0.70 * void_attenuation)

    # 2. Neon mint plasma: primary rim line, trailing filament, and sharp caustic crests
    l_neon = ((rim_fine * 1.4 + rim_core * 1.1 + trailing_filament * 1.2) * void_attenuation + 
              liquid_texture * 1.30 * void_attenuation + 
              all_glints * 0.90 * void_attenuation)

    # 3. Specular highlights: ONLY at peak glints and razor apex
    l_spec = (all_glints * 1.8 + rim_fine * 0.45 * np.clip(np.sin(theta * 2.0), 0.0, 1.0)) * void_attenuation

    # Color grading constants (Pure emerald & mint palette - NO blue, NO purple)
    # Deep Emerald: [0.0, 0.78, 0.32]
    # Vivid Mint-Green Plasma: [0.15, 0.98, 0.48]
    # White-Hot Specular Crest: [0.90, 1.00, 0.92]
    c_emerald = np.array([0.00, 0.76, 0.30], dtype=np.float32)
    c_neon = np.array([0.16, 0.98, 0.46], dtype=np.float32)
    c_spec = np.array([0.90, 1.00, 0.92], dtype=np.float32)

    rgb = np.zeros((height, width, 3), dtype=np.float32)
    rgb += np.outer(l_emerald, c_emerald).reshape(height, width, 3)
    rgb += np.outer(l_neon, c_neon).reshape(height, width, 3)
    rgb += np.outer(l_spec, c_spec).reshape(height, width, 3)

    # Filmic tone mapping curve
    rgb = rgb / (1.0 + rgb * 0.22)
    rgb = np.clip(rgb, 0.0, 1.0)
    rgb = rgb ** (1.0 / 1.08)

    # Strict pure black background threshold
    bg_gate = np.clip((rgb - 0.006) / 0.025, 0.0, 1.0)
    rgb = rgb * bg_gate

    # Strict pitch black core
    core_mask = np.clip((r - 0.42) / 0.08, 0.0, 1.0)
    rgb = rgb * core_mask[:, :, None]

    return np.clip(rgb * 255.0, 0, 255).astype(np.uint8)

if __name__ == '__main__':
    frame = render_frame(0.0, 512, 512)
    Image.fromarray(frame).save('scratch/preview_frame3.png')
    print("Frame 3 saved")
