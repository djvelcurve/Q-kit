
# Torq Standard

Two small, open formats that let any Q-App or Qortal website work with Torq,
and with each other, without code for one another. Draft v1 of
9 December 2026.

| Part | What your users get |
|---|---|
| [Comments](torq-standard-comments.md) (`tqc1`) | One comment thread per item: a video, a post, an app, a transaction. Comments written in your app show in Torq, and comments written in Torq show in your app. |
| [Embeds](torq-standard-embeds.md) (`tqe1`) | Links to your app or website show as cards in Torq posts: picture, title, text, and the item's comments. |

Both are plain QDN resources: no server, no account, no key. Anything your
app can publish, it can publish in these formats. Two reference modules do
the fiddly parts: [comments](torq-standard-comments.mjs) and
[embeds](torq-standard-embeds.mjs). Copy them into your project as they are.

To share this guide, post `qortal://APP/Torq/standard`. Torq shows the link
as a card, and opening it opens the guide.

## Comments in four steps

1. **Name the item.** Each item has a subject, a short text. For a QDN
   resource it is its service, its name in lower case, a line break and its
   identifier. The thread key `S` is a hash of it.

   ```js
   import { subjects, threadKey } from './torq-standard-comments.mjs';

   const subject = subjects.qdn('DOCUMENT', channelName, videoIdentifier);
   const S = await threadKey(subject);
   ```

2. **Read the thread** with one search, and build the tree. The text is in
   each row's description, so most comments need no download.

   ```js
   import { threadSearch, buildTree } from './torq-standard-comments.mjs';

   const rows = await qortalRequest(threadSearch(S));
   const { comments, count, hasSubjectRecord } = buildTree(rows, S);
   // comments: oldest first, answers nested in node.replies.
   // Show node.text as plain text. Fetch the body only when node.needsBody.
   ```

3. **Write a comment** as a COMMENT resource. The thread's first comment
   also publishes the subject record, in the same request.

   ```js
   import {
     buildBody, buildDescription, buildSubjectRecord,
     commentIdentifier, nameKey, newCommentId,
   } from './torq-standard-comments.mjs';

   const utf8ToBase64 = (text) => {
     let binary = '';
     for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
     return btoa(binary);
   };

   const text = 'Great video!';
   const resources = [{
     service: 'COMMENT',
     name: myName,
     identifier: commentIdentifier(S, '0', newCommentId()), // '0': on the item itself
     data64: utf8ToBase64(buildBody({ text })),
     description: buildDescription({ answersKey: await nameKey(channelName), text }),
   }];
   if (!hasSubjectRecord) {
     const record = buildSubjectRecord(subject, S);
     resources.push({
       service: 'COMMENT',
       name: myName,
       identifier: record.identifier,
       data64: utf8ToBase64(record.body),
       description: record.description,
     });
   }
   await qortalRequest({ action: 'PUBLISH_MULTIPLE_QDN_RESOURCES', resources });
   ```

   To answer a comment, use its `C` in place of `'0'` and its author's name
   for `answersKey`.

4. **Check your keys** against the test vectors (Comments, section 16), then
   go through the checklist (section 17).

Optional, and worth it: alerts for answers and mentions (section 11), and
the comment box that shows short comments larger while they fit on the
chain (section 9).

## Link cards in three steps

1. **Write a manifest**: one route per kind of share link, from the link's
   path to the resource it shows and the fields that make the card.

   ```json
   {
     "tqe": 1,
     "routes": [
       {
         "path": "video/{name}/{id}",
         "resource": { "service": "DOCUMENT", "name": "{name}", "identifier": ["{id}_metadata", "{id}"] },
         "card": "video",
         "fields": { "title": "$.title", "text": "$.fullDescription", "image": "$.videoImage", "duration": "$.duration" },
         "comments": true
       }
     ]
   }
   ```

2. **Publish it once** under your app's or website's own name, and again
   whenever your routes change.

   ```js
   await qortalRequest({
     action: 'PUBLISH_QDN_RESOURCE',
     service: 'JSON',
     name: myAppName,
     identifier: 'tqe1',
     data64: utf8ToBase64(JSON.stringify(manifest)),
   });
   ```

3. **Test it**: paste one of your links in Torq's post box. The card shows
   before you post.

## Qortal websites

- Websites follow the same two formats. Their links,
  `qortal://WEBSITE/{name}/{path}`, use the same manifest,
  `JSON/{name}/tqe1`. A name that has both an app and a website can keep a
  route to one of them with `"service": "APP"` or `"service": "WEBSITE"`.
- Opened in Qortal Hub, a website can call `qortalRequest` just like a
  Q-App: Core adds it to every page it renders. Check
  `typeof qortalRequest === 'function'` before you show a comment box, and
  show the thread without one where it is missing.
- A page that isn't a QDN resource of its own uses the subject
  `app:{website name}:{page path}`. When the page shows a QDN resource,
  such as an article stored as a DOCUMENT, use that resource's subject, so
  links to it from anywhere share one thread.

## Where Torq shows comments

- Under cards for Q-Tube videos, Subscreen films and series, and Q-Share
  shares, with Q-Tube's own older comments next to the new ones.
- Under the card of any app's or website's link whose manifest route sets
  `comments`.
- Under Torq posts: comments with a Torq post's subject show among its
  replies. Torq's own replies still use Torq's older format, and move to
  `tqc1` in a later version.

## For agents

Settings → Torq Standard → **Copy for agents** copies this page, both
specs and both reference modules as one Markdown text. Paste it into your
agent with the task, for example: "Add Torq Standard comments and link
cards to this app."

Rules that matter most:

- Copy the reference modules unchanged; check their keys against the test
  vectors before anything else.
- Comments are `service: 'COMMENT'`, searched with `mode: 'ALL'`. Keep only
  rows whose identifier matches exactly: searches ignore case, identifiers
  don't.
- Send the description on every publish, edits and deletes included. Never
  set a title.
- Show comment text and card fields as plain text, never as HTML. Load
  pictures only from Qortal (`qortal://IMAGE|THUMBNAIL/…` or a small data
  URL), never from the web.
- Delete by publishing the same identifier with `data64: 'RA=='` and the
  description `~tqc1~~x~`.
