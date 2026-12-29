/*! Open Historia — Modern Day opening policy rates. See docs/opening-economy.md for sources and estimates. */
// Percent per year, December 2015. The euro area starts at its common rate.
// Source: BIS, Central bank policy rates, https://data.bis.org/topics/CBPOL
export const openingPolicyRates = {
  Argentina: 33.001, Australia: 2, Austria: 0.05, Belgium: 0.05, Brazil: 14.25, Canada: 0.5,
  Chile: 3.5, China: 4.35, Colombia: 5.75, Croatia: 0.38, Cyprus: 0.05, "Czech Republic": 0.05,
  Denmark: -0.75, Estonia: 0.05, Finland: 0.05, France: 0.05, Germany: 0.05, Greece: 0.05,
  Hungary: 1.35, Iceland: 5.75, India: 6.75, Indonesia: 7.5, Ireland: 0.05, Israel: 0.1, Italy: 0.05,
  Kuwait: 2.25, Latvia: 0.05, Lithuania: 0.05, Luxembourg: 0.05, Macedonia: 3.25, Malaysia: 3.25,
  Malta: 0.05, Mexico: 3.25, Morocco: 2.5, Netherlands: 0.05, "New Zealand": 2.5, Norway: 0.75,
  Peru: 3.75, Philippines: 4, Poland: 1.5, Portugal: 0.05, Romania: 1.75, Russia: 11,
  "Saudi Arabia": 2, Serbia: 4.5, Slovakia: 0.05, Slovenia: 0.05, "South Africa": 6.25,
  "South Korea": 1.5, Spain: 0.05, Sweden: -0.35, Switzerland: -0.75, Thailand: 1.5, Turkey: 7.5,
  "United Kingdom": 0.5, "United States": 0.375,
  // IMF, Monetary and Financial Statistics, https://data.imf.org/en/datasets/MFS_IR
  // Monetary policy-related rates. Ukraine uses the NBU discount rate.
  Afghanistan: 1.8, Albania: 1.75, Angola: 11, Armenia: 8.75, Azerbaijan: 3, Bahamas: 4.5,
  Bangladesh: 5, Belarus: 25, Belize: 11, Benin: 2.5, Bulgaria: 0.01, "Burkina Faso": 2.5,
  "Cape Verde": 3.5, "Costa Rica": 2.25, "DR Congo": 2, "Dominican Republic": 5, Egypt: 9.25,
  Fiji: 0.5, Gambia: 23, Georgia: 8, Ghana: 26, Guatemala: 3, "Guinea-Bissau": 2.5, Guyana: 5,
  Honduras: 6.25, Iraq: 6, "Ivory Coast": 2.5, Jamaica: 5.25, Jordan: 1.5, Kazakhstan: 16,
  Kenya: 11.5, Kyrgyzstan: 10, Mali: 2.5, Mauritius: 4.4, Moldova: 19.5, Mongolia: 13, Nepal: 7,
  Niger: 2.5, Nigeria: 11, "Papua New Guinea": 6.25, Paraguay: 5.75, Qatar: 4.5, Senegal: 2.5,
  "Sierra Leone": 9.5, Suriname: 12.5, "São Tomé and Príncipe": 10, Tajikistan: 8, Togo: 2.5,
  "Trinidad and Tobago": 4.75, Ukraine: 22, Uzbekistan: 9,
};

// An alternative instrument used as an estimate where policy data is absent.
// Source: IMF, Monetary and Financial Statistics, discount rates (same release).
export const discountEstimates = {
  Algeria: 4, "Antigua and Barbuda": 6.5, Barbados: 7, Bolivia: 2.5, Botswana: 6, Burundi: 9.82,
  Cameroon: 2.45, "Central African Republic": 2.45, Chad: 2.45, Comoros: 1.296, Dominica: 6.5,
  Ecuador: 9.12, "Equatorial Guinea": 2.45, Gabon: 2.45, Grenada: 6.5, Japan: 0.3, Lesotho: 10.49,
  Malawi: 27, Maldives: 10, Mauritania: 9, Mozambique: 9.95, Myanmar: 10, Oman: 1.35, Pakistan: 6.5,
  "Republic of the Congo": 2.45, Rwanda: 10.5, "Saint Kitts and Nevis": 6.5, "Saint Lucia": 6.5,
  "Saint Vincent and the Grenadines": 6.5, "Sri Lanka": 15, Swaziland: 5.75, Tanzania: 16, Uganda: 22,
  Uruguay: 30, Vanuatu: 1.85, Venezuela: 29.5, Zambia: 16.87,
};
