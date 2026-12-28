# Delta Board Style Guide

This document defines the visual identity and brand guidelines for Delta Board.

## Folded notes

The folded corner of each note echoes the yellow triangle in the logo. Keep the
hand-drawn details in the headings and illustrations so the cards stay easy to
read. Use system fonts and a subtle dot grid in both themes.

## Color Palette

### Primary Colors

| Name             | Hex       | Usage                                               |
| ---------------- | --------- | --------------------------------------------------- |
| **Delta Yellow** | `#fed443` | Primary brand color, logo, accents, primary buttons |
| **Delta Amber**  | `#cf8f26` | Logo outline and selected vote border               |
| **Brown ink**    | `#5b4237` | Mascot details and text on yellow                   |

### Accent Shades (for mascot/illustrations)

| Name                | Hex       | Usage                   |
| ------------------- | --------- | ----------------------- |
| **Highlight Amber** | `#ebb00b` | Illustration highlights |
| **Shadow Gold**     | `#d19718` | Illustration shading    |

## Dark Theme

Delta Board supports a dark theme that follows OS preference by default and can be manually overridden via a toggle in the header. The user's choice persists in localStorage.

The toggle cycles through three states: **Auto** (follows OS) → **Dark** → **Light** → Auto.

### Dark Palette

| Variable             | Light Value | Dark Value |
| -------------------- | ----------- | ---------- |
| `--color-bg`         | `#fffbf2`   | `#211e1c`  |
| `--color-dot`        | `#e5dac9`   | `#443c34`  |
| `--color-marker`     | `#ffdd65`   | `#896006`  |
| `--color-white`      | `#ffffff`   | `#342e2a`  |
| `--color-text`       | `#342b26`   | `#fff8ec`  |
| `--color-text-light` | `#67594f`   | `#d1c4b7`  |
| `--color-brown`      | `#432f27`   | `#fff1db`  |
| `--color-border`     | `#d5cabb`   | `#62574e`  |
| `--color-well`       | `#287750`   | `#83dda8`  |
| `--color-well-bg`    | `#dff2e5`   | `#263f36`  |
| `--color-delta`      | `#ad7000`   | `#ffcc80`  |
| `--color-delta-bg`   | `#fff0ba`   | `#483923`  |
| `--color-error`      | `#ad3024`   | `#ff998d`  |

Dark overrides are applied via a `[data-theme="dark"]` selector in `shared.css`. An inline script in `<head>` reads localStorage before CSS loads to prevent a flash of the wrong theme.

## Typography

**System fonts** - No custom fonts needed. Fast loading, familiar feel.

```css
font-family:
  -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Oxygen, Ubuntu,
  sans-serif;
```

### Scale

| Element                  | Desktop   | Mobile   |
| ------------------------ | --------- | -------- |
| Board title and headings | 1.5rem    | 1.25rem  |
| Notes and composer       | 1.0625rem | 1rem     |
| Presence and buttons     | 0.9375rem | 0.875rem |

Typography, spacing, shape, elevation, focus, and semantic color values are defined as
CSS custom properties in `src/DeltaBoard.Server/wwwroot/css/shared.css`. Component rules
in `styles.css` consume those shared tokens rather than defining their own visual
constants. Tokens preserve the values in this guide in both light and dark themes.

Use a `1.25` line height for headings, `1.4` for supporting text, and `1.5` for body
copy. Keep compact labels and status chips visually secondary without reducing
descriptive text below the small/meta size.

## Focus

Keyboard focus uses a `3px` solid outline with a `3px` offset. The
`--color-focus-ring` token resolves to the high-contrast text color in each theme.
Interactive controls must not suppress this focus indicator. Semantic borders and
glows can supplement the outline, but they do not replace it.

## Logo & Mascot

### Logo Mark (`mark.svg`)

- A stylized delta (triangle) with a dynamic swoosh
- Use on the paper background in both themes
- Minimum size: 32px
- Clear space: At least 8px on all sides

### Mascot Characters

Two expressive delta characters convey application state:

| Character   | File              | Usage                                                            |
| ----------- | ----------------- | ---------------------------------------------------------------- |
| Happy Delta | `happy-delta.svg` | Landing page, success states, empty states with positive framing |
| Sad Delta   | `sad-delta.svg`   | 404 pages, error pages (5xx), connection lost                    |

The mascots have:

- Expressive eyes with `#fef8f5` highlights
- Brown limbs (`#5b4237`) that gesture emotionally
- Warm, hand-drawn aesthetic

## Visual Elements

### Notes and controls

- Use `12px` corners and a darker fold at the bottom right of each note.
- Keep buttons at least `2.75rem` tall. Leave room for the focus outline.
- Use an outlined star for available votes and a filled star on yellow for selected votes. Keep the vote count visible in both states.
- Show **Edit** and **Delete** on the author's cards on touch devices, on hover, and when a control has keyboard focus.
- Pair the connected dot with a text description for assistive technology. Show **Reconnecting** and **Disconnected** as static text.
- Use an empty circle for not ready and a checkmark for ready. Keep the icons distinct in forced colors.

## Page Templates

### Landing Page

- Center the happy mascot above the headline and highlight **two columns**.
- In dark mode, round the backdrop, not the image, so the mascot's hands and feet stay visible.
- Use a yellow **Create a board** button with a brown outline and offset shadow.
- List saved boards below the introduction.

### Header

- Keep the header free of dots. Highlight the board name with a yellow stroke.
- On mobile, move presence and readiness below the board name.

### Board Page

- Put the composer above both categories. Keep the two destination buttons side by side.
- Pair **What went well** with a smiling sun and mint notes. Pair **Delta** with a triangle and pale yellow notes.
- At widths of 768 px or less, stack both categories without hiding any cards.

### Error Pages (404, 5xx)

- Centered content
- Sad Delta mascot prominently displayed
- Friendly, apologetic copy
- Clear action to return home

## Tone of Voice

- **Friendly**: "Oops! We couldn't find that board."
- **Helpful**: "Create a new board or go back home."
- **Human**: Avoid jargon, be conversational
- **Brief**: Short sentences, scannable content

## File Naming

- Logo: `mark.svg`
- Mascots: `happy-delta.svg`, `sad-delta.svg`
- Icons: `icon-{name}.svg`
