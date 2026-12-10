
# Torq Standard: Embeds v1 (draft)

Status: draft, 2026-12-09. One `JSON` resource per app or website, identifier
`tqe1`.
Reference code: [torq-standard-embeds.mjs](torq-standard-embeds.mjs), which
uses the subjects of [torq-standard-comments.mjs](torq-standard-comments.mjs).
Part of the [Torq Standard](torq-standard.md), with
[Comments](torq-standard-comments.md).

An app or a Qortal website publishes one small file that says what its links
point at. Then a link to it, posted in Torq or any app that follows this
standard, shows as a card: picture, title, text, the item's comment thread.
No app needs code for another app, and links posted before the file existed
get their cards too.

## 1. How it works

1. Your app keeps its own share links, such as
   `qortal://APP/Q-Tube/video/simon/qtube_vid_example_abc123`. A website's
   links work the same way: `qortal://WEBSITE/{name}/{path}`.
2. You publish a manifest once, under your app's name, that turns such a path
   into the QDN resource it shows, and says which of its fields make the card.
3. A reader that sees a link to your app fetches your manifest (cached for a
   day), matches the path, fetches the resource, and draws the card. If the
   item has a comment thread, the card shows its count and opens it.

A link straight to a resource (`qortal://{SERVICE}/{name}/{identifier}`)
needs no manifest: readers use its QDN title, description and thumbnail.

## 2. The manifest

A `JSON` resource published by the name that publishes the app or website,
with the identifier `tqe1` (`JSON` takes one file of up to 25 KiB):

```json
{
  "tqe": 1,
  "routes": [
    {
      "path": "video/{name}/{id}",
      "resource": {
        "service": "DOCUMENT",
        "name": "{name}",
        "identifier": ["{id}_metadata", "{id}"]
      },
      "card": "video",
      "fields": {
        "title": "$.title",
        "text": "$.fullDescription",
        "image": "$.videoImage",
        "kicker": "$.category",
        "duration": "$.duration"
      },
      "comments": true
    },
    {
      "path": "channel/{name}",
      "card": "profile",
      "fields": { "title": "{name}" },
      "comments": "name:{name}"
    }
  ]
}
```

Only the app's own name can publish `JSON/{app name}/tqe1`, so a manifest
always speaks for the app. Publish it from your app with
`PUBLISH_QDN_RESOURCE` (`service: 'JSON'`, `identifier: 'tqe1'`), and
publish it again whenever your routes change.

A name that publishes both an app and a website has one manifest for both.
A route is for both kinds of link unless it sets `"service": "APP"` or
`"service": "WEBSITE"`.

## 3. Routes

| Field | |
|---|---|
| `path` | The link's path after `qortal://APP/{name}/` or `qortal://WEBSITE/{name}/`, with `{var}` for a segment. A last `{var*}` takes the rest of the path. |
| `service` | Optional. `APP` or `WEBSITE` keeps the route to that kind of link; left out, it is for both. |
| `resource` | Optional. The QDN resource the link shows: `service`, `name`, `identifier`, each a template. `identifier` may be a list, tried in order: the first that exists is the item. |
| `card` | The layout: `video`, `audio`, `image`, `article`, `product`, `profile`, `event` or `item`. Readers may draw some alike; unknown means `item`. |
| `fields` | Where the card's text and picture come from (section 4). |
| `comments` | `true` for the resource's own thread (its QDN subject, Comments standard section 2), a template for another subject (`name:{name}`, `app:q-mintership:{address}`), or left out for none. Readers put a template's result in the Comments standard's form (names in lower case, and so on). |

Matching:

- Take the link's path without `?…` or `#…`, split it at `/` and decode each
  segment (`%20` becomes a space). Do the same with `path`.
- A literal segment must be equal, case included. `{var}` takes any one
  segment that isn't empty. A last `{var*}` takes one or more segments,
  joined with `/`.
- Routes are tried in order; the first that matches wins. A route whose
  `service` is the other kind of link is skipped.
- Templates put the values back as they are: `"{id}_metadata"` with `id` of
  `qtube_vid_abc` gives `qtube_vid_abc_metadata`.

## 4. Card fields

| Field | Shown as | Limit shown |
|---|---|---|
| `title` | the card's title | 120 characters |
| `text` | up to three lines under it | 300 characters |
| `image` | the picture | see below |
| `kicker` | a small label over the title (a category, a kind) | 40 characters |
| `badge` | a short status on the picture or beside the title ("Live", "Sold out") | 24 characters |
| `duration` | a length badge, in seconds, for `video` and `audio` | |
| `author` | who made it; the resource's name when left out | 40 characters |

Each value is either:

- **a path into the resource's JSON**, starting `$.`: `$.title`,
  `$.videos.0.title` (numbers are list positions); or
- **a template** with the route's `{var}` values: `"{name}"`,
  `"qortal://THUMBNAIL/{name}/{id}"`.

Values must be text (or a number for `duration`). Readers show them as plain
text, never HTML, and cut them to the limits above.

**Pictures** are only `data:image/png|jpeg|webp|gif;base64,…` or
`qortal://{SERVICE}/{name}/{identifier}` of an `IMAGE` or `THUMBNAIL`
resource. Readers ignore web addresses: a card must not load anything from
outside Qortal, so nobody is tracked by looking at a post.

**When a field is missing**, readers use the resource's QDN metadata: its
title, its description, and a `THUMBNAIL` resource with the same name and
identifier if there is one. A route without `fields` works for apps that
set good QDN metadata.

## 5. What readers do

1. For a link `qortal://APP/{name}/{path}` or
   `qortal://WEBSITE/{name}/{path}`, fetch `JSON/{name}/tqe1` once a day,
   and remember for a day that a name has none.
2. Find the first route that matches. No route, no manifest, or a resource
   that can't be fetched: show the plain app card they show today.
3. Fetch the resource (the first identifier in the list that exists), fill
   the fields, and draw the card in the reader's own style with an Open
   button. To find it, search with `identifier` and `prefix=true`, then keep
   the row whose identifier is exactly the one asked for and whose size isn't
   32 (deleted): searches ignore case and match the start. The button opens the original link, so the app shows exactly what
   the card showed.
4. With `comments`, count the thread with one search (Comments standard,
   section 12), show the count on the card, and open the thread from it.
   Comments written in the reader go to the same thread, so they show in
   your app.
5. Cache what was fetched for a few minutes; a card is not a live view.

A reader's own cards for an app it knows well may come first; the manifest
covers every other app, and every route the reader doesn't know.

## 6. Share links that embed well

- **One item, one stable path.** Put the publisher's name and the identifier
  in it (`video/{name}/{id}`), never a session, a search or a page number.
  Keep old paths working forever: posts keep their links.
- **Text that stands alone.** A title under 80 characters and a first line
  of text that says what the item is.
- **A picture of its own**: a `THUMBNAIL` resource, or a small data URL in
  the item's JSON (Q-Tube's `videoImage`), about 640×360 or 512×512.
- **A thread.** Use the item's QDN subject for its comments (Comments
  standard), and say so with `comments: true`.
- **Test it**: paste a link in Torq's post box; the card shows before you
  post.

## 7. Checklist

An app or website follows this standard when it:

- [ ] publishes `JSON/{its name}/tqe1` with `"tqe": 1` and its routes;
- [ ] gives every shareable item a stable path that a route matches;
- [ ] points `fields` at text and pictures that exist for every item, or sets
      QDN title, description and thumbnail;
- [ ] sets `comments` for items with a comment thread.

A reader follows it when it caches manifests, matches routes as in section
3, shows fields as plain text within the limits, loads pictures only from
Qortal, and falls back to its plain app card.
