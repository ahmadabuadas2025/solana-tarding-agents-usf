# The landing page

A scroll-scrubbed hero: one AI-generated shot that plays forward as you scroll
down and backward as you scroll up, then the page settles into a real site.

Plain HTML, CSS and vanilla JavaScript. No build step.

## Running it

The hero needs a local server, because browsers block `fetch` on `file://`
URLs and the video is loaded as a Blob:

```bash
npx http-server site -p 4173
```

The API server also serves this page at `/` when it is running, so
`npm run dev` from the repository root is usually enough.

Double-clicking `index.html` shows the designed still-image hero instead of the
scroll video. That is the intended fallback, not a bug.

## The hero video

`assets/hero-scrub.mp4`, `hero-poster.jpg` and `hero-ending.jpg` are not in
git: they are binary, they are several megabytes, and they would be carried by
every clone forever.

```bash
./site/fetch-assets.sh
```

That downloads the rendered hero and runs the encodes the scrub needs, in
particular a keyframe every eight frames. Without that keyframe density the
scrub stutters, because a browser can only seek precisely to a keyframe.

The page is complete without them. Every caption still plays, every section
still works, and the hero falls back to a designed still.
