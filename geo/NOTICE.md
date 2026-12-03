# ip-country.bin

Built by `build-geo.mjs` from:

- **IP → country:** [@ip-location-db/geo-whois-asn-country](https://github.com/sapics/ip-location-db) — data by the
  [Number Resource Organization (NRO)](https://www.nro.net/), licensed under
  [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Reduced to /16 (/20 where mixed) for IPv4 and /24 for IPv6.
- **Country points:** centre of each country's largest polygon in [world-atlas](https://github.com/topojson/world-atlas)
  (Natural Earth, public domain); a few overseas territories use fixed approximate centres (see `EXTRA` in the script).
- **Continents:** [countries-list](https://github.com/annexare/Countries) (MIT).

Apps that ship this file show: "Country data: NRO (CC BY 4.0)".
