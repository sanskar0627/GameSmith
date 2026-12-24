# Android builder

Turns a game's generated Capacitor 9 project into a **signed AAB** (upload to
Google Play) and **APK** (install on a phone to test). Used by the ship jobs
(`lib/server/ship/jobs.ts`); never reached by browsers.

## What's inside

- Node 24 (runs `server.mjs`, no dependencies) and Temurin JDK 21.
- Android cmdline-tools, `platforms;android-37.0`, `build-tools;37.0.0`, platform-tools.
- `@capacitor/android` 9 and a **pre-warmed Gradle home**: dependencies, the Gradle 9.8.2
  distribution and the build cache, from building `native/template/android` once,
  laid out exactly like a job. Jobs run `./gradlew --offline --build-cache`, so the
  container needs **no network** at job time.

## API

All requests need `Authorization: Bearer $BUILDER_TOKEN` (24+ characters).

- `GET /health` → `{ ok, busy }` (no auth).
- `POST /keygen` `{ alias, password, dname }` → `{ p12, sha256, sha1 }`: a new PKCS12 upload key
  (RSA 4096, valid 10,000 days). The app seals it with the keyring right away.
- `POST /build` with a gzipped tar of `android/` (+ `android/keystore.properties` and
  `android/upload.p12`) → NDJSON stream of `phase`, `log` and a final `result`
  (`aab`, `apk` base64, `apksigner verify` and `aapt2 dump badging` output).
  One build at a time (409 when busy), 15-minute timeout, the process group is killed on timeout.

## Build and run

```sh
# Image (context = repo root; builders/android/Dockerfile.dockerignore keeps it small)
docker build -f builders/android/Dockerfile -t gamesmith-android-builder .
# Behind a proxy, Java needs its own settings, and some networks block Maven Central:
#   --build-arg HTTPS_PROXY=http://host:port
#   --build-arg JAVA_PROXY_OPTS="-Dhttps.proxyHost=host -Dhttps.proxyPort=port"
#   --build-arg MAVEN_CENTRAL_MIRROR=https://maven-central.storage-download.googleapis.com/maven2

# Run (compose: `--profile android up -d android-builder`)
docker network create --internal gamesmith-builder
docker run -d --name gamesmith-android-builder --network gamesmith-builder \
  --read-only --tmpfs /tmp:size=512m,exec --tmpfs /work:size=2g,uid=10001,gid=10001,mode=0700,exec \
  -v android-gradle:/opt/gradle-home --memory 3g --memory-swap 3g --cpus 2 --pids-limit 512 \
  --cap-drop ALL --security-opt no-new-privileges -e BUILDER_TOKEN=... gamesmith-android-builder
```

Then set `ANDROID_BUILDER_URL` and `ANDROID_BUILDER_TOKEN` for the app and worker.
In production, put the builder and the worker on one internal network and don't
publish its port. The `/work` and `/tmp` tmpfs mounts need `exec` (Gradle loads
native helpers from them).

Resource notes: Gradle runs with `-Xmx1536m`, `--no-daemon`, two workers. A build
of a small game takes about 1 to 3 minutes warm on 2 CPUs. The image is about 1.9 GB.
