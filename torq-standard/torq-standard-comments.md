
# Torq Standard: Comments v1 (draft)

Status: draft, 2026-12-09. Service `COMMENT`, identifier prefix `tqc1-`.
Reference code: [torq-standard-comments.mjs](torq-standard-comments.mjs).
Part of the [Torq Standard](torq-standard.md), with
[Embeds](torq-standard-embeds.md).

One comment section per thing, shared by every Q-App. A comment written
under a Q-Tube video in Torq shows in Q-Tube, and one written in Q-Tube shows
in Torq. The thing can be any QDN resource (a video, a film, an article, a
post, an app) or something on the chain (a transaction, an account, a name).

What an app gets from it:

- **The whole thread, every level, from one search** that takes about a
  millisecond: comments have a service of their own, so the node looks through
  a few rows instead of every document on QDN.
- **The text of most comments in that search**, so a thread shows without
  downloading anything.
- **Most comments stored on the chain itself**, so every node has them at
  once and they can't be lost.
- **Word search** over every comment, from any app.
- **Counts** for a whole page of items from one search.
- **Hub alerts** when someone answers or mentions you, from any app.
- **The same key as Qortal Hub's app reviews**, so comments about an app and
  its reviews can meet.
- **No salt and no library**: SHA-256 and string building.

## 1. Words used here

| Word | Meaning |
|---|---|
| Subject | The thing a thread is about, written as a short text (section 2). |
| Thread key `S` | The first 16 hex characters of SHA-256(subject). |
| Comment id `C` | 12 random characters, `a`–`z` and `0`–`9`, chosen by the writer. |
| Parent `P` | `0` for a comment on the subject itself, or the `C` of the comment it answers. |
| Name key | The first 16 hex characters of SHA-256(the name, trimmed, in lower case). |

SHA-256 is taken over the UTF-8 bytes of the text, and hex is lower case.
"Lower case" means JavaScript's `toLowerCase()`, without a locale.

## 2. Subjects

| Kind | Subject | Example |
|---|---|---|
| QDN resource | `{SERVICE}:{name}`, a line break, `{identifier}` | `DOCUMENT:simon james`⏎`qtube_vid_example_abc123_metadata` |
| QDN resource without an identifier | `{SERVICE}:{name}` | `APP:torq` |
| Transaction | `tx:{signature}` | `tx:3tQ7…` |
| Block | `block:{height}` | `block:2100000` |
| Account or AT (a trade) | `address:{address}` | `address:QhKg9DUiJViD1Z5aVb9tzmatVvezUTa7pu` |
| Registered name (a profile) | `name:{name}` | `name:simon james` |
| Group | `group:{group id}` | `group:694` |
| Anything else | `app:{app or website name}:{key}` | defined by that app or website, such as a page's path |

- SERVICE in upper case. Names and app names trimmed and in lower case
  (Qortal names are unique whatever their case, so this only removes
  mistakes).
- The line break is one `\n` (shown as ⏎ in this page). Leave it and the
  identifier out when the resource has no identifier, or its identifier is
  `default`.
- The identifier exactly as published. No URL encoding: `simon james`, not
  `simon%20james`.
- At most 200 bytes, so its record fits in a description (section 6).
- A QDN subject is exactly the text Qortal Hub hashes for its app reviews
  (`COMMENT/{reviewer}/qhub_review_v1_{SERVICE}_{key}`), so an app's thread
  key is its review key: `S` of `APP:torq` is `c15fec2b66a28b75`, and Hub's
  reviews of Torq are `qhub_review_v1_APP_c15fec2b66a28b75`.

The subject is the resource that **is** the item, not a page that shows it.
A Q-Tube video linked from Torq, from Q-Tube and from a website is one
subject, so all three show one thread. Section 13 lists the subjects of known
apps, and an app can declare the subjects of its own links (Embeds standard).

## 3. Identifiers and searches

A comment is a COMMENT resource published under the commenter's name:

```
tqc1-{S}-{P}-{C}
tqc1-b23a0cdd0c20a7ae-0-k3v9q2x7m1pa              a comment on the video (36 characters)
tqc1-b23a0cdd0c20a7ae-k3v9q2x7m1pa-z8w2e4r6t0yu   an answer to it (47 characters)
tqc1-b23a0cdd0c20a7ae-subject                     what the thread is about (section 6)
tqc1-b23a0cdd0c20a7ae-owner                       the publisher's record (section 10)
```

**Why COMMENT.** Core searches by going through every resource of the
service it is asked about. On a node on 2026-12-09, COMMENT held 31 resources
and DOCUMENT 117,038; the same search took about 1 ms and 32–40 ms. Comments
in a service of their own stay fast however much else QDN holds. COMMENT takes
one public file of up to 500 KiB; Core refuses encrypted data in it, so this
standard is for public comments.

| You want | Search |
|---|---|
| The whole thread, every level | `identifier=tqc1-{S}-&prefix=true` |
| Only comments on the subject | `identifier=tqc1-{S}-0-&prefix=true` |
| Answers to one comment | `identifier=tqc1-{S}-{C}-&prefix=true` |
| Every comment everywhere (counts) | `identifier=tqc1-&prefix=true` |
| One person's comments | `identifier=tqc1-&prefix=true&name={name}` |

- Always send `service=COMMENT`. Without a service, Core falls back to a far
  slower database search.
- Always send `mode=ALL`. The default, `LATEST`, keeps one resource per name,
  so it hides a person's second comment.
- `prefix=true` makes **every** text filter a "starts with", the description
  too. A search that also filters the description (alerts, word search)
  leaves `prefix` off; `identifier=tqc1-` then means "contains", which is fine
  because every row is checked anyway.
- Searches ignore case; identifiers don't. Keep only rows whose identifier
  starts with exactly `tqc1-{S}-` and either matches
  `^tqc1-[0-9a-f]{16}-(0|[a-z0-9]{12})-[a-z0-9]{12}$` (a comment) or ends in
  `-subject` or `-owner` (the two records).
- Identifiers use only lower-case letters, digits and `-`, so the `_`
  wildcard of Core's database search never matters.

## 4. Description: the fast path

Every comment sets a description, **edits included**. Readers search with
`includemetadata=true` and draw the thread straight from the results.

A line of tokens, a line break, then the text, 240 bytes at most (Core cuts
the rest):

```
~tqc1~~r:435d51c8fc0d6319~
Great video!
The part at 3:10 is my favourite.
```

| Token | Meaning |
|---|---|
| `~tqc1~` | Always first. |
| `~r:{name key}~` | The person it answers: the author of the parent comment; for a comment on the subject, the subject's publisher (a QDN subject's name, or a `name:` subject). |
| `~@:{name key}~` | Someone the text mentions. Up to three. |
| `~t:{tag}~` | A hashtag: no `#`, lower case, no spaces or `~`, at most 24 bytes. Up to three. |
| `~m~` | The body has pictures, video or files. |
| `~+~` | The text goes on in the body. |
| `~k:{words}~` | Keywords from the part of the text the description leaves out. Never shown. |
| `~x~` | Deleted. |
| `~s~` | This is the subject record (section 6). |

- Tokens are read from the first line only. The text after the line break
  may hold anything, `~` included. Readers skip tokens they don't know.
- **A text that fits** goes in whole, line breaks kept. With `~tqc1~~r:…~` in
  front, 213 bytes of text fit: the whole text of 89% of a sample of 245
  recent Torq replies.
- **A text that doesn't fit** gets `~+~`, keeps its start (about 160 bytes,
  cut at a whole character and not inside a word), and fills the rest of the
  240 bytes with `~k:…~`: lower-case words from the rest of the text,
  separated by single spaces, without `~`. Which words is up to the writer,
  since search only looks for them. The reference module picks the most
  frequent first, then the longest, and skips common words and words the
  description already holds. On 93 long Torq posts, search then found 97% of
  each post's five most telling words, against 77% with the start alone.
- Send the description on **every** publish. A publish without one leaves the
  old description on the nodes that have it, and readers would keep showing
  the old text.
- **No title.** Leave it empty and never put keywords there: apps that list
  QDN resources show titles.

## 5. Body

The resource itself is a small JSON file:

```json
{"tqc":1,"text":"Great video!\nThe part at 3:10 is my favourite."}
```

| Field | |
|---|---|
| `tqc` | `1`. |
| `text` | Plain text. Mentions as `@name`, or `@{name}` when the name has a space, as Torq writes them. Links written out (`qortal://…`, `https://…`). No HTML. |
| `parent` | Only when `P` is a comment in an older format (section 14): `{ "service", "name", "identifier" }`. |
| `media` | Optional: `[{ "service": "IMAGE", "identifier": "tqc1-…-i1" }]`. Pictures, videos and files are resources of their own, under the commenter's name unless the entry has a `name`, with the comment's identifier plus `-i1`, `-v1`, `-f1` and so on, published in the same `PUBLISH_MULTIPLE_QDN_RESOURCES` request. Never base64 inside the body. Entries may add `mimeType`, `width`, `height`. |
| `edited` | Optional: the time of the last edit, in ms. |
| Anything else | An app's own extras, under its own key, such as `"torq": { … }`. Other apps ignore them, so `text` must make sense alone. |

**Keep it small.** Core stores any single file of 239 bytes or less inside
the transaction itself, whatever the service, so every node has it at once
and it can't be lost. On a node that had never fetched them, such bodies read
in 2–7 ms, while bodies kept off the chain took up to 2 seconds, or didn't
arrive within 8. A comment with up to 220 bytes of text and no media fits:
90% of the same sample. That is why the body names no subject, author, time or
app: the subject record names the subject once per thread, and Core's search
gives the author, `created` and `updated`.

## 6. The subject record

A comment's identifier holds only `S`, a hash. Search results and alerts need
to know what the thread is about, so each thread has one small record:

- COMMENT `tqc1-{S}-subject`, under any name.
- Description `~tqc1~~s~`, a line break, then the subject (which may hold its
  own line break).
- Body `{"tqc":1,"subject":"…"}`, small enough for the chain.

When you publish a comment and the thread search shows no subject record,
publish one in the same request (section 8). Usually only a thread's first
comment does. Two records from two names are harmless.

Trust a record only when the first 16 hex characters of SHA-256 of its
subject are `S`. Then any name's record will do: the hash proves it. If its
description hasn't reached your node, read its body.

## 7. Reading a thread

1. Search once:
   `/arbitrary/resources/search?service=COMMENT&identifier=tqc1-{S}-&prefix=true&mode=ALL&includemetadata=true&excludeblocked=true&limit=0`,
   or from a Q-App:
   ```js
   const rows = await qortalRequest({
     action: 'SEARCH_QDN_RESOURCES',
     service: 'COMMENT',
     identifier: `tqc1-${S}-`,
     prefix: true,
     mode: 'ALL',
     includeMetadata: true,
     excludeBlocked: true,
     limit: 0,
   });
   ```
   For a big thread, page with `limit=200&reverse=true` and `before=`.
2. Keep the rows section 3 allows. The `-subject` and `-owner` rows are
   records, not comments.
3. A row is deleted if its size is 32 bytes or less or its description has
   `~x~`. Show "Deleted" in its place only if it has answers.
4. Order by `created`, the time Core gives, never a time inside the body.
5. Each `P` points at the comment whose `C` equals it. If two comments share
   a `C`, the older keeps it. A comment goes under an older comment only, so
   two answers can't point at each other and vanish. A comment whose parent
   is missing (or newer) shows at the top level.
6. Show the description's text, never its keywords. Fetch the body
   (`/arbitrary/COMMENT/{name}/{identifier}`) only for `~+~` or `~m~`, or for a
   row without a `~tqc1~` description (its metadata hasn't reached this node
   yet: 1–2% of recent small resources, 5–8% of bigger ones).
7. A row with `updated` was edited.
8. A row of 256 bytes or less is stored on the chain (section 9 uses this).
9. Apply the publisher's record (section 10). `excludeblocked=true` already
   leaves out the names the user blocked.

## 8. Writing, editing, deleting

```js
const utf8ToBase64 = (text) => {
  let binary = '';
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary);
};

const resources = [{
  service: 'COMMENT',
  name: myName,
  identifier, // tqc1-{S}-{P}-{C}
  data64: utf8ToBase64(body), // section 5
  description, // section 4, every time
}];
if (!threadHasSubjectRecord) {
  resources.push({
    service: 'COMMENT',
    name: myName,
    identifier: `tqc1-${S}-subject`,
    data64: utf8ToBase64(JSON.stringify({ tqc: 1, subject })),
    description: `~tqc1~~s~\n${subject}`,
  });
}
await qortalRequest({ action: 'PUBLISH_MULTIPLE_QDN_RESOURCES', resources });
```

- **Edit:** publish the same identifier again with the new body (`edited`
  set) and the new description.
- **Delete:** publish the same identifier with `data64: 'RA=='` (one byte) and
  the description `~tqc1~~x~`. Core lists it as size 32. QDN can't take a
  resource back, so this is how Qortal apps delete.

## 9. The comment box (recommended)

So that writing a comment feels the same in every app:

- **Bigger while it fits on the chain.** While the body you would publish is
  239 bytes or less, show the text in the box about a quarter larger than
  the app's normal text. The moment it no longer fits, ease it back to the
  normal size (about 150 ms), and grow it again if the writer deletes. Never
  go below the normal size.
- Decide from the exact body you will publish, not from a character count:
  emoji and many alphabets take 2–4 bytes a character.
- The first time the text shrinks, say why in one line, once: "Longer
  comments are saved to QDN instead of the chain."
- In threads, show comments stored on the chain (size 256 or less) in the same
  larger text. Comments with pictures, video or files keep the normal size.
- No counter and no title field. Keywords are picked when the comment is
  published, without asking.

The larger text rewards short comments, and tells writers and readers which
comments live on the chain.

## 10. The publisher's record (optional)

The publisher of a QDN subject, or the name of a `name:` subject, can publish
COMMENT `tqc1-{S}-owner`:

- Description `~tqc1~~h:{C}~~h:{C}~~pin:{C}~`: hidden and pinned comments,
  plus `~lock~` to close the thread.
- When the lists don't fit: description `~tqc1~~+~` and the body
  `{"tqc":1,"hidden":[],"pinned":[],"locked":false}`.

It comes back in the thread search. Apply it only when its name is the
subject's publisher. A hidden comment folds into "Hidden by {name}" with a
Show button; a locked thread gets no comment box.

## 11. Alerts

One Hub filter catches answers and mentions from every app that follows this
standard:

```js
await qortalRequest({
  action: 'NOTIFICATION_ADD',
  notifications: [{
    notificationId: `tqc1-${myNameKey}`,
    link: 'qortal://APP/YourApp/comment/{name}/{identifier}',
    message: 'New answer or mention',
    filters: {
      service: 'COMMENT',
      identifier: 'tqc1-',
      keywords: [`~r:${myNameKey}~`, `~@:${myNameKey}~`],
      excludeBlocked: true,
      mode: 'ALL',
    },
  }],
});
```

`keywords` match if any one of them is in the description. Leave `prefix`
off (section 3). The same filters as a search, with `includemetadata=true`
and `reverse=true`, list them inside an app. To open one in its thread, read
the thread's subject record (section 6).

## 12. Counting and finding

- **One subject:** the thread search; count the comments that aren't deleted.
- **A page of items:** one search for `identifier=tqc1-&prefix=true` with
  `after=` set to the oldest item's time, then group the rows by `S`. No
  comment can be older than its subject. A thread search per item works too,
  at about 1 ms each.
- **Words:** `service=COMMENT&identifier=tqc1-&description={word}&mode=ALL&includemetadata=true&reverse=true`,
  without `prefix`, finds comments whose description holds the word, case
  ignored: their whole text when it fits, else the start and the keywords.
  For several words, search the longest and check the others in the
  returned descriptions. Matching is "contains" (`art` finds `start`), and a
  word can also match inside a token, so check each hit's text and keywords
  before showing it. Encode the word once with `encodeURIComponent`: Hub
  passes search values on as they are. Each hit's subject record says what
  it is about.

## 13. Known subjects

| App | Item | Subject | Older comments to show too |
|---|---|---|---|
| Torq | post; a reply's thread is its first post's | `DOCUMENT:{name}`⏎`{post identifier}` | Torq and Quitter replies |
| Torq | Rev | `DOCUMENT:{name}`⏎`{Rev identifier}` | Torq Rev replies |
| Q-Tube | video | `DOCUMENT:{channel}`⏎`{qtube_vid_…_metadata}` | its BLOG_COMMENT comments, without answers to SuperLikes |
| Subscreen | film, series | the resource that holds its details: `DOCUMENT:{name}`⏎`{…_metadata}`, or `PLAYLIST:{name}`⏎`{identifier}` | its BLOG_COMMENT comments, in Q-Tube's format but keyed by the title's `commentsId` |
| Q-Share, q-support | share, issue | `DOCUMENT:{name}`⏎`{its _metadata identifier}` | their BLOG_COMMENT comments |
| q-fund | crowdfund | `DOCUMENT:{name}`⏎`{crowdfund identifier}` | its BLOG_COMMENT comments |
| SubWire | article | `DOCUMENT:{name}`⏎`{article identifier}` | none |
| Qortal Hub, Torq Q-App cards | app, website, widget | `APP:{name}`, `WEBSITE:{name}`, a widget with its identifier | Hub's reviews share the key |
| Q-Mintership | nomination | `app:q-mintership:{nominee address}`, to agree with its developer | Q-Mintership 4 comments |
| Torq chain cards | transaction, trade, block | `tx:{signature}`, `address:{AT address}`, `block:{height}` | none |
| Any | a profile | `name:{name}` | none |
| Any website | a page that isn't a QDN resource of its own | `app:{website name}:{page path}` | none |

Apps write only `tqc1`, never an older format: an app that shows an item's
older comments reads them, and answers to them use section 14.

## 14. Answering an older comment

An app may show comments in its own older format next to `tqc1` comments of
the same subject. To answer one of those, set `P` to the first 12 hex
characters of SHA-256 of that comment's QDN subject
(`{SERVICE}:{name}`⏎`{identifier}`, section 2) and put
`{ "service", "name", "identifier" }` in `body.parent`. Readers that load the
older comments compute the same key to find the answer's place.

## 15. Likes

Not in v1. Apps keep their own likes for now; Torq's work on any identifier.
A later version will add reactions as `tqr1-{S}-{C}`, most likely in
CHAIN_COMMENT (239 bytes at most, always on the chain), where Q-Tube already
keeps its video likes.

## 16. Test vectors

| Input | Output |
|---|---|
| `S` of `DOCUMENT:simon james`⏎`qtube_vid_example_abc123_metadata` | `b23a0cdd0c20a7ae` |
| `S` of `DOCUMENT:simon james`⏎`MhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-AbCdEfGhIjKlMnO-v1` | `863a17ae1dd14cac` |
| `S` of `APP:torq` (Hub: `qhub_review_v1_APP_c15fec2b66a28b75`) | `c15fec2b66a28b75` |
| `S` of `tx:3tQ7exampleSignatureBase58` | `2944ae96c8ab58bd` |
| `S` of `address:QhKg9DUiJViD1Z5aVb9tzmatVvezUTa7pu` | `965e5c417a19d543` |
| `S` of `name:simon james` | `7be3b17dbd787f4c` |
| Name key of `Simon James` (and ` simon james`) | `435d51c8fc0d6319` |
| Name key of `Bob` | `81b637d8fcd2c6da` |
| Name key of `Alice` | `2bd806c97f0e00af` |
| Older-comment key of DOCUMENT, `Simon James`, `MhNiRYdzkaP9dz-Tj2WBN-AAAAAAAAAAAAAA-BBBBBBBBBBBBBBB-v1` | `4d0cbd60e43a` |
| Description of an answer to Simon James saying `Great video!`⏎`The part at 3:10 is my favourite.` | `~tqc1~~r:435d51c8fc0d6319~`⏎`Great video!`⏎`The part at 3:10 is my favourite.` (73 bytes) |
| Its body | `{"tqc":1,"text":"Great video!\nThe part at 3:10 is my favourite."}`: 66 bytes, so on the chain |
| Subject record of the video above | `tqc1-b23a0cdd0c20a7ae-subject`, description `~tqc1~~s~`⏎`DOCUMENT:simon james`⏎`qtube_vid_example_abc123_metadata` (64 bytes), body 77 bytes |

An example of a long text, an answer to Bob of 396 bytes that begins "Steps
to create an entity relationship diagram", gives this description with the
reference module (any choice of keywords is valid):

```
~tqc1~~r:81b637d8fcd2c6da~~+~~k:relationships cardinality attributes connecting~
Steps to create an entity relationship diagram: first identify the entities, the things your system keeps track of, like customers, orders and products. Then
```

The Hub keys were checked against the four app reviews on QDN on 2026-12-09.

## 17. Checklist

An app follows this standard when it:

- [ ] builds subjects as in section 2, and uses the item's subject from
      section 13;
- [ ] publishes comments as COMMENT `tqc1-{S}-{P}-{C}` with the body of
      section 5, and the description of section 4 on every publish;
- [ ] publishes the subject record with a thread's first comment;
- [ ] reads a thread with one `service=COMMENT&mode=ALL` search, and fetches
      bodies only when the description says so;
- [ ] checks identifiers exactly, and a subject record against `S`;
- [ ] treats `~x~` and resources of 32 bytes or less as deleted;
- [ ] shows `text` as plain text, never as HTML, and never shows keywords.

Optional: the comment box (9), the publisher's record (10), alerts (11).
