# Updates

Vahti updates itself with [Sparkle](https://sparkle-project.org). It reads `appcast.xml` from the repository's latest
GitHub release, offers a newer build beside the island, and installs it only when you choose Update.

Sparkle accepts an update signed with Vahti's own key. The private half is the repository secret `SPARKLE_PRIVATE_KEY`.
The build workflow works out the public half from it and puts that in the app. Without the secret, builds still work,
but they have no "Check for Updates…" and never look for updates.

## Set up the key, once

On your Mac, in a checkout of this repository:

```sh
KEYS="$(scripts/sparkle.sh)/bin/generate_keys"
"$KEYS" --account vahti-sparkle
"$KEYS" --account vahti-sparkle -x ~/vahti-sparkle.key
gh secret set SPARKLE_PRIVATE_KEY --repo ollisulopuisto/vahti < ~/vahti-sparkle.key
rm ~/vahti-sparkle.key
```

The key stays in your login keychain. Keep a copy in a password manager as well. Never commit it or paste it into a
chat or an issue.

Better still, keep it and the Apple secrets where only a run of `main` can read them:

1. In the repository's Settings > Environments, open `release` (or make it) and under *Deployment branches and tags*
   allow only `main`.
2. Add the same secrets to that environment: `SPARKLE_PRIVATE_KEY`, the certificate and its password, `APPLE_ID`,
   `APPLE_APP_PASSWORD` and `APPLE_TEAM_ID`.
3. Make a notarized build without **publish**. When it works, delete the repository secrets of the same names.

Then make a notarized build of `main` and install it by hand. Copies from before that can't update themselves.

## Publish an update

1. Raise `CFBundleShortVersionString` and `CFBundleVersion` in `app/Info.plist`, and add the version to `CHANGELOG.md`
   and `app/changelog.json`. Sparkle compares `CFBundleVersion`, so it must be higher than the published one.
2. Run **Build & Package Vahti** on `main` with **notarize** and **publish** on.

The workflow makes the release `vVERSION` with the disk image, its checksum and the signed `appcast.xml`. It stops before
building if the version is already tagged, the build number isn't higher or the changelog entry is missing. Pushing
a tag publishes nothing. Only the job that tests and builds runs code from packages, and it sees no secret; another signs
what it made, and a third, the only one that can write to the repository, delivers it. The files pass between them as
workflow artifacts kept for a day. A run without **publish** only adds a disk image to the draft release, which
nobody is offered.

Every installed copy looks at the release GitHub marks as latest. Don't mark another release, one without
`appcast.xml`, as latest: checks fail until the next published update.

## If the key is lost

Make a new one and replace the secret. Sparkle accepts a changed key as long as the app is signed with the same Apple
Developer ID. Don't change both at once: installed copies would then refuse the update.
