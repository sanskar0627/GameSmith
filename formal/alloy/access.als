module access

abstract sig Bool {}
one sig Yes extends Bool {}

abstract sig Method {}
one sig GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE extends Method {}

fun Safe : set Method { GET + HEAD + OPTIONS }

abstract sig Prefix {}
one sig ApiGames, ApiPlay, ApiWebhooks, ApiHealth, ApiOther extends Prefix {}

abstract sig Guard {}
one sig OwnerGuard, PlayGuard, SignatureGuard, NoGuard extends Guard {}

abstract sig Route {
  methods: set Method,
  prefix: one Prefix,
  guard: one Guard,
  cookieAuth: lone Yes,
  scoped: lone Yes,
  gamePath: lone Yes,
  blockedCrossSite: set Method
}

sig User {}

abstract sig Visibility {}
one sig Private, Link, Public extends Visibility {}

abstract sig Origin {}
one sig AppOrigin, ContentOrigin, NullOrigin, NativeOrigin extends Origin {}
sig SiteOrigin extends Origin {}

sig Key {}

sig Game {
  owner: one User,
  visibility: one Visibility,
  deleted: lone Yes,
  ownerDeleted: lone Yes,
  published: lone Build,
  publicKey: one Key,
  allowedOrigins: set SiteOrigin,
  shownKeys: set Key
}

sig Build { bgame: one Game, contentKey: one Key }
sig NativeBuild { ngame: one Game, installToken: lone Key }
sig PlaySession { sgame: one Game }

fact keysAreDistinctSecrets {
  all disj a, b: Build | a.contentKey != b.contentKey
  all disj a, b: NativeBuild | no a.installToken & b.installToken
  all disj a, b: Game | a.publicKey != b.publicKey
  no Build.contentKey & Game.publicKey
  no Build.contentKey & NativeBuild.installToken
  no Game.publicKey & NativeBuild.installToken
  all g: Game | g.published in bgame.g
}

fact privateRotatesContentKeys {
  all g: Game | g.visibility = Private implies no (bgame.g).contentKey & g.shownKeys
}

sig Request {
  route: one Route,
  method: one Method,
  viewer: lone User,
  target: one Game,
  crossSite: lone Yes,
  origin: lone Origin,
  token: lone PlaySession,
  key: lone Key,
  signed: lone Yes
}

pred canWrite[r: Request] {
  some r.viewer
  r.viewer = r.target.owner
  no r.target.deleted
}

pred proxyRefuses[r: Request] {
  some r.crossSite
  r.method in r.route.blockedCrossSite
}

pred playOriginAllowed[r: Request] {
  no r.origin or r.origin in AppOrigin + ContentOrigin + NullOrigin + NativeOrigin or r.origin in r.target.allowedOrigins
}

pred liveForPlay[g: Game] {
  no g.deleted
  some g.published
}

pred guardPasses[r: Request] {
  r.route.guard = OwnerGuard implies (some r.viewer and (some r.route.scoped implies canWrite[r]))
  r.route.guard = PlayGuard implies (playOriginAllowed[r] and liveForPlay[r.target] and (r.key = r.target.publicKey or r.token.sgame = r.target))
  r.route.guard = SignatureGuard implies some r.signed
}

pred allowed[r: Request] {
  r.method in r.route.methods
  not proxyRefuses[r]
  guardPasses[r]
}

pred contentServed[g: Game, k: Key] {
  some b: Build | b.bgame = g and g.published = b and b.contentKey = k
  no g.deleted
  no g.ownerDeleted
}

assert NoForeignGameAccess {
  all r: Request | (allowed[r] and r.route.prefix = ApiGames) implies (r.viewer = r.target.owner and no r.target.deleted)
}

assert SignedOutOnlyReachesPublicSurfaces {
  all r: Request | (allowed[r] and no r.viewer) implies r.route.prefix in ApiPlay + ApiWebhooks + ApiHealth
}

assert CookieRoutesRefuseCrossSiteWrites {
  all rt: Route, m: rt.methods - Safe | some rt.cookieAuth implies m in rt.blockedCrossSite
}

assert CsrfExemptionsOnlyPlayAndWebhooks {
  all rt: Route, m: rt.methods - Safe | m not in rt.blockedCrossSite implies (rt.prefix in ApiPlay + ApiWebhooks and no rt.cookieAuth)
}

assert EveryRouteGuarded {
  all rt: Route | rt.guard = NoGuard implies (rt.prefix = ApiHealth and rt.methods in Safe)
}

assert GameRoutesCheckOwnership {
  all rt: Route | (rt.guard = OwnerGuard and some rt.gamePath) implies some rt.scoped
}

assert PlaySessionsStayInTheirGame {
  all r: Request | (allowed[r] and r.route.prefix = ApiPlay and r.key != r.target.publicKey) implies r.token.sgame = r.target
}

assert PlayOriginsArePerGame {
  all r: Request | (allowed[r] and r.route.prefix = ApiPlay and r.origin in SiteOrigin) implies r.origin in r.target.allowedOrigins
}

assert NoPlayOnDeletedOrUnpublished {
  all r: Request | (allowed[r] and r.route.prefix = ApiPlay) implies liveForPlay[r.target]
}

assert PrivateContentNeedsAFreshKey {
  all g: Game, k: g.shownKeys | g.visibility = Private implies not contentServed[g, k]
}
