FROM node:24-bookworm-slim AS deps
WORKDIR /opt/native
COPY native/package.json native/package-lock.json ./
RUN npm ci --no-audit --no-fund && npm cache clean --force

FROM node:24-bookworm-slim
ARG JAVA_PROXY_OPTS=""
ARG MAVEN_CENTRAL_MIRROR=""
ARG CMDLINE_TOOLS_VERSION=17093898
ARG ANDROID_PLATFORM=platforms;android-37.0
ARG BUILD_TOOLS=37.0.0

ENV JAVA_HOME=/opt/java/openjdk \
    ANDROID_HOME=/opt/android-sdk \
    ANDROID_SDK_ROOT=/opt/android-sdk \
    GRADLE_USER_HOME=/opt/gradle-home \
    BUILD_TOOLS=${BUILD_TOOLS}
ENV PATH=${JAVA_HOME}/bin:${ANDROID_HOME}/cmdline-tools/latest/bin:${ANDROID_HOME}/build-tools/${BUILD_TOOLS}:${PATH}

COPY --from=eclipse-temurin:21-jdk-noble /opt/java/openjdk /opt/java/openjdk

RUN apt-get update \
  && apt-get install -y --no-install-recommends ca-certificates curl unzip tar gzip \
  && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL "https://dl.google.com/android/repository/commandlinetools-linux-${CMDLINE_TOOLS_VERSION}_latest.zip" -o /tmp/tools.zip \
  && mkdir -p "${ANDROID_HOME}/cmdline-tools" \
  && unzip -q /tmp/tools.zip -d "${ANDROID_HOME}/cmdline-tools" \
  && mv "${ANDROID_HOME}/cmdline-tools/cmdline-tools" "${ANDROID_HOME}/cmdline-tools/latest" \
  && rm /tmp/tools.zip

RUN yes | JAVA_TOOL_OPTIONS="${JAVA_PROXY_OPTS}" sdkmanager --licenses > /dev/null \
  && JAVA_TOOL_OPTIONS="${JAVA_PROXY_OPTS}" sdkmanager "platform-tools" "${ANDROID_PLATFORM}" "build-tools;${BUILD_TOOLS}" > /dev/null \
  && chmod -R a+rX "${ANDROID_HOME}"

COPY --from=deps /opt/native/node_modules /opt/native/node_modules

RUN if [ -n "${MAVEN_CENTRAL_MIRROR}" ]; then mkdir -p "${GRADLE_USER_HOME}/init.d" && printf '%s\n' \
  "def mirror = '${MAVEN_CENTRAL_MIRROR}'" \
  "def fix = { RepositoryHandler repos -> repos.withType(MavenArtifactRepository).configureEach { r -> if (r.url.toString().startsWith('https://repo.maven.apache.org/maven2')) { r.url = mirror } } }" \
  "settingsEvaluated { s -> fix(s.pluginManagement.repositories); fix(s.dependencyResolutionManagement.repositories) }" \
  "gradle.beforeProject { p -> fix(p.buildscript.repositories); fix(p.repositories) }" \
  > "${GRADLE_USER_HOME}/init.d/maven-mirror.gradle"; fi

COPY native/template/android /opt/native/warm/android
RUN cd /opt/native/warm \
  && mkdir -p node_modules/@capacitor && cp -r /opt/native/node_modules/@capacitor/android node_modules/@capacitor/ \
  && mkdir -p android/app/src/main/assets/public \
  && printf '<!doctype html><title>warm</title>' > android/app/src/main/assets/public/index.html \
  && cd android && chmod +x gradlew \
  && JAVA_TOOL_OPTIONS="${JAVA_PROXY_OPTS}" ./gradlew --no-daemon --build-cache --console=plain bundleRelease assembleRelease \
  && cd / && rm -rf /opt/native/warm /tmp/* \
  && rm -rf "${GRADLE_USER_HOME}/daemon" "${GRADLE_USER_HOME}/.tmp"

COPY builders/android/server.mjs /opt/builder/server.mjs

RUN useradd --system --uid 10001 --home-dir /work --create-home builder \
  && chown -R builder:builder "${GRADLE_USER_HOME}" /work

USER builder
WORKDIR /work
ENV NODE_ENV=production PORT=4200
EXPOSE 4200
CMD ["node", "/opt/builder/server.mjs"]
