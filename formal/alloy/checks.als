module checks

open generated/routes
open access

check NoForeignGameAccess for 3 but 4 Request, 6 Key
check SignedOutOnlyReachesPublicSurfaces for 3 but 4 Request, 6 Key
check CookieRoutesRefuseCrossSiteWrites for 3
check CsrfExemptionsOnlyPlayAndWebhooks for 3
check EveryRouteGuarded for 3
check GameRoutesCheckOwnership for 3
check PlaySessionsStayInTheirGame for 3 but 4 Request, 6 Key
check PlayOriginsArePerGame for 3 but 4 Request, 6 Key, 6 Origin
check NoPlayOnDeletedOrUnpublished for 3 but 4 Request, 6 Key
check PrivateContentNeedsAFreshKey for 4 but 8 Key

run OwnerCanUseGameRoutes { some r: Request | allowed[r] and r.route.prefix = ApiGames and r.method not in Safe } for 3 but 4 Request, 6 Key
run PlayersCanPlayPublishedGames { some r: Request | allowed[r] and r.route.prefix = ApiPlay and r.method = POST and no r.viewer } for 3 but 4 Request, 6 Key
run SiteOriginAllowedByOwner { some r: Request | allowed[r] and r.route.prefix = ApiPlay and r.origin in SiteOrigin } for 3 but 4 Request, 6 Key, 6 Origin
run CrossSiteBlocked { some r: Request | r.method in r.route.methods and proxyRefuses[r] } for 3 but 4 Request, 6 Key
