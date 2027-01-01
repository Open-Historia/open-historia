# Region names in Modern Day

The Modern Day map keeps its own IDs, borders, original names and owners.
Each row of `scripts/region-subdivisions.txt` pairs a map ID and its expected
source name with a Unicode subdivision identifier. A plus joins subdivisions
that occupy a single entry on this map. The original source name is checked
both during generation and when a scenario opens. Player renames take
precedence. Areas without a reliable match retain their scenario names.

The localised names under `src/runtime/generated/regionLabels/` come from
[Unicode CLDR 48](https://www.unicode.org/Public/cldr/48/), with a few
clarifications for the 2016 scenario. Coverage varies by language. Chinese labels use simplified
characters for display. Searches also match alternate spellings from the
original and traditional Chinese tables. The character mappings come from
the same CLDR archive. The English table also supplies the ID and source name for each row. Always
regenerate the tables together. Keep the two Minsk regions separate, for
example, even though their original labels are identical.

To refresh the names, download the official `cldr-common-48.zip` from the
release above and run `node scripts/generate-region-names.mjs /path/to/cldr-common-48.zip`.
The generator verifies the archive before reading it. There are no downloads
during a game or a normal build.

## City search

The additional city spellings in `src/runtime/generated/cityAliases.js`
and `src/runtime/generated/cityLabels/` are adapted from the
[GeoNames geographical database](https://www.geonames.org/)
([31 December 2026 extracts](https://download.geonames.org/export/dump/), used under
[Creative Commons Attribution 4.0](https://creativecommons.org/licenses/by/4.0/))
and the time zone city names in Unicode CLDR 48. The GeoNames spelling
tables retain their CC BY 4.0 licence.

Search uses the English aliases alongside the original map name. It uses
the existing translated labels in languages with a complete dictionary.
For other languages the extra table is loaded with the region names.
Aliases apply only to a matching city name and location. A single
unambiguous local spelling can fill a missing label. Labels from a
scenario or a language pack and campaign renames take precedence.
The additional names do not enter the general interface dictionary.

To rebuild, put `cities500.zip`, `alternateNamesV2.zip` and
`cldr-common-48.zip` in one directory and run
`python3 scripts/generate-city-names.py /path/to/archives`.
The script checks the exact input digests. GeoNames replaces its extracts
daily. For a refresh, review any differences in matched names and locations
before accepting updated digests. The join uses a matching spelling, a
distance limit, a few explicit IDs for ambiguous capitals and a check for
competing matches. Historic and colloquial aliases are excluded.
The coordinates stored with the result come from the game scenario.

## Unicode notice

The following notice applies to the Unicode data.

```text
UNICODE LICENSE V3

COPYRIGHT AND PERMISSION NOTICE

Copyright © 2019-2025 Unicode, Inc.

NOTICE TO USER: Carefully read the following legal agreement. BY
DOWNLOADING, INSTALLING, COPYING OR OTHERWISE USING DATA FILES, AND/OR
SOFTWARE, YOU UNEQUIVOCALLY ACCEPT, AND AGREE TO BE BOUND BY, ALL OF THE
TERMS AND CONDITIONS OF THIS AGREEMENT. IF YOU DO NOT AGREE, DO NOT
DOWNLOAD, INSTALL, COPY, DISTRIBUTE OR USE THE DATA FILES OR SOFTWARE.

Permission is hereby granted, free of charge, to any person obtaining a
copy of data files and any associated documentation (the "Data Files") or
software and any associated documentation (the "Software") to deal in the
Data Files or Software without restriction, including without limitation
the rights to use, copy, modify, merge, publish, distribute, and/or sell
copies of the Data Files or Software, and to permit persons to whom the
Data Files or Software are furnished to do so, provided that either (a)
this copyright and permission notice appear with all copies of the Data
Files or Software, or (b) this copyright and permission notice appear in
associated Documentation.

THE DATA FILES AND SOFTWARE ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY
KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF
THIRD PARTY RIGHTS.

IN NO EVENT SHALL THE COPYRIGHT HOLDER OR HOLDERS INCLUDED IN THIS NOTICE
BE LIABLE FOR ANY CLAIM, OR ANY SPECIAL INDIRECT OR CONSEQUENTIAL DAMAGES,
OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS,
WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION,
ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THE DATA
FILES OR SOFTWARE.

Except as contained in this notice, the name of a copyright holder shall
not be used in advertising or otherwise to promote the sale, use or other
dealings in these Data Files or Software without prior written
authorization of the copyright holder.

SPDX-License-Identifier: Unicode-3.0

```
