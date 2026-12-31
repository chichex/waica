# Light multiplies over the scene already drawn on the canvas

> Amended by [ADR 0040](./0040-a-pixel-perfect-scene-draws-from-whole-pixels-of-its-frame.md): a pixel-perfect scene under a fixed resolution draws every frame, lit or not, through the Post Effects' pass into a target of the resolution's size without MSAA, shown at a whole scale.

A lit scene is drawn exactly as an unlit one — straight into the canvas, blending on sRGB values (ADR 0025) — and its light then lands on top: a light-map rendered at the game's internal resolution is drawn over the frame as one multiply-blended quad, and Emissive drawables are drawn after it at full brightness. A scene with no lights and no Post Effect never touches a render target, so turning lighting on changes no sprite edge, and Ambient Light 1.0 with no lights leaves the frame identical. Only a Post Effect renders the scene into a render target.

## Considered Options

Drawing every lit scene into a linear render target — three's default, and the path a Post Effect needs anyway — was rejected: translucent edges blend in linear space there, so lighting a scene would change every soft sprite edge and break the zero-tolerance Sprite Batch parity the end-to-end suite holds. Lighting inside each material was rejected because every drawable, including the Sprite Batch instance shader, would need a light-aware variant.

## Consequences

Light darkens and brightens sRGB values, not linear ones, so falloff looks slightly different from a physically based multiply. A scene that adds a Post Effect renders into an 8-bit render target that receives the same sRGB values as the canvas, so its translucent edges blend exactly as they do without one.

A 3D scene in high dynamic range (`render.post.hdr`, issue #434) renders into a half-float target that still holds sRGB values, not linear ones: the same encoding goes on past 1, so light above white is kept and the materials, the background and every translucent edge follow the canvas's path. Only the target's type changes. The Post Effects' pass decodes it to linear for exposure and ACES tone mapping and encodes it again before the color grade and the vignette; an effect that needs linear light decodes the target the same way.

The bloom (`render.post.bloom`, issue #442) is one: three's `BloomNode` blurs the decoded light above a threshold and the pass adds it to the frame on linear light, before exposure and tone mapping, so the halo darkens and rolls off with the light it comes from. It needs the half-float target, because an 8-bit one holds nothing above white.
