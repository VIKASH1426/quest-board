# Skins for the Legion room

A skin swaps the soldiers' art without changing any code. Auras, smoke, movement and speech bubbles stay code-driven, so they work with any art.

## Make a skin
1. Make a folder `public/skins/<skin-id>/`. The id uses only lowercase letters, digits and dashes (e.g. `pixel-guard`).
2. Put your images in that folder, next to a `skin.json`:

```json
{
  "name": "Pixel Guard",
  "size": { "width": 56, "height": 72 },
  "pixelated": true,
  "agents": {
    "quick-fixer": {
      "displayName": "Flicker",
      "images": { "idle": "flicker-idle.png", "working": "flicker-work.png" }
    }
  }
}
```

3. Open `/legion`, click **Skins**, pick it, and press **Validate skin**.

## The fields
- `name`: what the Skins menu shows.
- `size`: the size every image is drawn at, in pixels. 56×72 matches the built-in soldiers. An image of a different size still works; Validate warns about it.
- `pixelated`: `true` for pixel art. It keeps hard edges when scaled (`image-rendering: pixelated`).
- `agents`: one entry per agent name (`quick-fixer`, `implementer`, `test-runner`, `reviewer`, `scribe`, ...). Agents you leave out keep the built-in silhouette.
- `displayName` (optional): the soldier's name with this skin. A name you type in the Skins panel still wins.
- `images`: one file per state. Only `idle` is needed.

## States
| State | When |
|---|---|
| `idle` | Resting in the Shadow Pool |
| `rising` | Just given work |
| `marching` | On the way to the project |
| `working` | Using tools on the task |
| `waiting` | Kneeling: its quest needs your seal |
| `returning` | Finished, going back to the pool |
| `fallen` | The run failed |

A missing state uses that agent's `idle` image. The room still adds the pose for each state (sinking, kneeling, flickering) and the aura, so an idle-only skin already looks alive. The example skin `public/skins/ember-sigils/` is idle-only.

## Formats and tips
- `.png`, `.webp`, `.gif` or `.svg`.
- Use a **transparent background**, and leave a little space at the top for the glowing eyes and bubbles to breathe.
- Keep the figure standing on the bottom edge: soldiers are lined up by their feet.
- Keep files small (under 2 MB each; a few KB is typical).

## Safety
- Skin images are always shown with `<img>`. Browsers run no scripts and load nothing external from an SVG shown that way.
- **Validate skin** also rejects SVGs with `<script>`, `<foreignObject>`, `on…=` attributes, `javascript:` URLs, or any link or `url(...)` that isn't a `#fragment` inside the same file. Rejected images aren't shown.
- Image names must be plain file names in the skin folder (no `/`, `\` or `..`), and the server only reads inside `public/skins/`.

## What Validate reports
Missing files, wrong sizes, unsafe SVGs, unknown states, and JSON mistakes, each in plain language. A skin whose `skin.json` can't be read shows a notice in the room and falls back to the built-in silhouettes; the room never crashes over a skin.

Your skin choice and renames are saved in this browser only (localStorage), not in the database.
