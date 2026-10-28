import numpy as np
import cv2
from PIL import Image
import os
import sys

def render_orb_frame(t_norm, width=400, height=400):
    # Normalized coordinates [-1.22, 1.22]
    y, x = np.mgrid[-1.22:1.22:complex(0, height), -1.22:1.22:complex(0, width)]
    r = np.sqrt(x*x + y*y)
    theta = np.arctan2(y, x)

    # Seamless periodic time harmonics
    w_t = 2.0 * np.pi * t_norm
    cos_t = np.cos(w_t)
    sin_t = np.sin(w_t)
    cos_2t = np.cos(2.0 * w_t)
    sin_2t = np.sin(2.0 * w_t)

    # Base sphere radius
    R0 = 0.81
    
    # Fluid dynamic organic surface ripples
    w1 = 0.016 * np.sin(2.0 * theta + 0.8 * sin_t)
    w2 = 0.012 * np.cos(3.0 * theta - 0.7 * cos_t)
    w3 = 0.008 * np.sin(5.0 * theta + 1.1 * cos_2t)
    w4 = 0.005 * np.cos(7.0 * theta - 0.9 * sin_2t)
    
    R_outer = R0 + w1 + w2 + w3 + w4

    # Secondary trailing outer filament on the lower-left & bottom (reference signature)
    double_rim_mask = np.clip((np.sin(theta + 1.6 + 0.3 * sin_t) + 0.4) / 0.8, 0.0, 1.0) ** 1.6
    R_trailing = R_outer + 0.040 * double_rim_mask + 0.006 * np.sin(4.0 * theta + cos_t)
    dist_trailing = np.abs(r - R_trailing)
    trailing_filament = np.exp(-((dist_trailing / 0.0085) ** 2)) * 1.6 * double_rim_mask

    # Distance to primary rim
    dist_rim = np.abs(r - R_outer)

    # Razor-sharp neon-green plasma edge
    rim_edge = np.exp(-((dist_rim / 0.0075) ** 2)) * 2.4
    rim_core = np.exp(-((dist_rim / 0.016) ** 2)) * 1.3
    rim_halo = np.exp(-((dist_rim / 0.048) ** 2)) * 0.55

    # Luminous emerald bloom outside the orb
    outside = np.maximum(0.0, r - R_outer)
    bloom = (
        np.exp(-((outside / 0.060) ** 2)) * 0.70 +
        np.exp(-((outside / 0.15) ** 2)) * 0.32 +
        np.exp(-((outside / 0.36) ** 2)) * 0.10
    )

    # Fluid shell mask for swirling liquid ripples (thicker on upper-left)
    inner_wall = 0.56 - 0.14 * np.clip(np.sin(theta - 2.1), 0.0, 1.0)
    in_shell = np.clip((r - inner_wall) / 0.08, 0.0, 1.0) * np.clip((R_outer - r) / 0.045, 0.0, 1.0)

    # Tangential fluid flow & glassy caustics
    flow_angle = theta + 0.7 * (R_outer - r) + 0.22 * sin_t
    flow_rad = r + 0.035 * np.sin(4.0 * theta + cos_t)

    c1 = np.sin(6.0 * flow_angle + 11.0 * flow_rad + 1.3 * sin_t)
    c2 = np.cos(8.0 * flow_angle - 14.0 * flow_rad - 1.0 * cos_t)
    c3 = np.sin(14.0 * flow_angle + 7.0 * flow_rad + 1.5 * cos_2t)

    caustic_mix = 0.50 * c1 + 0.32 * c2 + 0.18 * c3
    caustic_lines = np.clip(caustic_mix * 0.5 + 0.5, 0.0, 1.0) ** 2.6

    # Liquid vortex swirls in upper-left
    vortex_weight = np.clip(np.sin(theta - 1.9), 0.0, 1.0) ** 2.2
    vortex_stream = np.sin(11.0 * (R_outer - r) + 3.5 * flow_angle + 1.4 * sin_t)
    vortex_caustic = (np.clip(vortex_stream * 0.5 + 0.5, 0.0, 1.0) ** 2.5) * vortex_weight * 1.6

    liquid_body = in_shell * (caustic_lines * 1.3 + vortex_caustic)

    # Localized specular glints (crisp white-mint highlights at grazing crests)
    # 1. Top rim crest
    g1 = (np.clip(np.cos(theta - 1.48 - 0.12 * sin_t), 0.0, 1.0) ** 10.0) * np.exp(-((dist_rim / 0.009) ** 2)) * 3.2
    # 2. Lower-right crescent crest
    g2 = (np.clip(np.cos(theta + 0.72 + 0.15 * cos_t), 0.0, 1.0) ** 7.5) * np.exp(-((dist_rim / 0.010) ** 2)) * 2.7
    # 3. Left liquid ripple crest
    g3 = (np.clip(np.cos(theta - 2.55 + 0.20 * sin_2t), 0.0, 1.0) ** 8.0) * np.exp(-((dist_rim / 0.010) ** 2)) * 2.0

    all_glints = g1 + g2 + g3

    # Pitch black center void cutoff
    void_mask = np.clip((r - 0.45) / 0.11, 0.0, 1.0) ** 2.4

    # Layer intensities
    i_emerald = (bloom * 0.95 + 
                 rim_halo * 0.90 * void_mask + 
                 liquid_body * 0.65 * void_mask)

    i_neon = ((rim_edge * 1.5 + rim_core * 1.1 + trailing_filament * 1.25) * void_mask + 
              liquid_body * 1.35 * void_mask + 
              all_glints * 0.80 * void_mask)

    i_spec = all_glints * 1.7 * void_mask

    # Color grading: strictly pure emerald & mint green, NO blue/purple
    # Emerald: [0.0, 0.80, 0.32]
    # Neon mint: [0.12, 1.00, 0.46]
    # Specular white-mint: [0.88, 1.00, 0.92]
    c_emerald = np.array([0.00, 0.80, 0.32], dtype=np.float32)
    c_neon = np.array([0.14, 1.00, 0.46], dtype=np.float32)
    c_spec = np.array([0.88, 1.00, 0.92], dtype=np.float32)

    rgb = np.zeros((height, width, 3), dtype=np.float32)
    rgb += np.outer(i_emerald, c_emerald).reshape(height, width, 3)
    rgb += np.outer(i_neon, c_neon).reshape(height, width, 3)
    rgb += np.outer(i_spec, c_spec).reshape(height, width, 3)

    # Tone mapping preserving deep chromatic vibrancy
    rgb = rgb / (1.0 + rgb * 0.20)
    rgb = np.clip(rgb, 0.0, 1.0)

    # Pure black background gate
    bg_gate = np.clip((rgb - 0.006) / 0.025, 0.0, 1.0)
    rgb = rgb * bg_gate

    # Strict pitch black core
    core_mask = np.clip((r - 0.42) / 0.07, 0.0, 1.0)
    rgb = rgb * core_mask[:, :, None]

    # Convert to uint8 (0..255)
    return np.clip(rgb * 255.0, 0, 255).astype(np.uint8)

def generate_media():
    out_dirs = [
        r'c:\coding resource\hackthons\Greenloop-amity\greenloop\greenloop\frontend\public\media',
        r'c:\coding resource\hackthons\Greenloop-amity\greenloop\frontend\public\media'
    ]
    for d in out_dirs:
        os.makedirs(d, exist_ok=True)

    print("Generating 90-frame seamless looping video (3 seconds @ 30fps)...")
    num_frames = 90
    size = 400
    frames_rgb = []
    frames_bgr = []

    for i in range(num_frames):
        t_norm = i / float(num_frames)
        rgb_frame = render_orb_frame(t_norm, size, size)
        frames_rgb.append(Image.fromarray(rgb_frame))
        frames_bgr.append(cv2.cvtColor(rgb_frame, cv2.COLOR_RGB2BGR))
        if i % 15 == 0:
            print(f"Rendered frame {i}/{num_frames}")

    # Save high-res poster (frame 0)
    poster = render_orb_frame(0.0, 600, 600)
    for d in out_dirs:
        poster_path = os.path.join(d, 'green-energy-orb-poster.png')
        Image.fromarray(poster).save(poster_path)
        print(f"Saved poster to {poster_path}")

    # Save animated WebP (loops seamlessly, ultra-crisp, native browser support)
    for d in out_dirs:
        webp_path = os.path.join(d, 'green-energy-orb.webp')
        frames_rgb[0].save(
            webp_path,
            save_all=True,
            append_images=frames_rgb[1:],
            duration=33, # ~30fps
            loop=0,
            quality=90
        )
        print(f"Saved animated WebP to {webp_path} ({os.path.getsize(webp_path) / 1024:.1f} KB)")

    # Save MP4 video using OpenCV VideoWriter (fourcc mp4v)
    for d in out_dirs:
        mp4_path = os.path.join(d, 'green-energy-orb.mp4')
        fourcc = cv2.VideoWriter_fourcc(*'mp4v')
        vw = cv2.VideoWriter(mp4_path, fourcc, 30.0, (size, size))
        for bgr in frames_bgr:
            vw.write(bgr)
        vw.release()
        print(f"Saved MP4 to {mp4_path} ({os.path.getsize(mp4_path) / 1024:.1f} KB)")

    print("Media export complete!")

if __name__ == '__main__':
    generate_media()
