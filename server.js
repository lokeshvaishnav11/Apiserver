



'use strict';

const express = require('express');
const axios = require('axios');
const { createClient } = require('redis');
const crypto = require('node:crypto');
const http = require('node:http');
const https = require('node:https');
const net = require('node:net');
const { json } = require('node:stream/consumers');

const app = express();

const PORT = Number(process.env.PORT || 3088);

const API_BASE_URL =
  process.env.API_BASE_URL ||
  'http://13.140.57.215:3000/sport';

const HEADERS = {
  'x-api-key':
    process.env.UPSTREAM_API_KEY ||
    '1cfdeb5a7b55d02111f3e2bd324f609f2330c928',

  'x-api-secret':
    process.env.UPSTREAM_API_SECRET ||
    '0e3be4c11c551261575a87b50a0b14da1c87c50aada2770c765a1ed6f2d5b84b'
};

const BETFAIR_MATCHES_URL =
  process.env.BETFAIR_MATCHES_URL ||
  'http://200.97.175.210:4909/matches';

const CASINO_BASE_URL =
  process.env.CASINO_BASE_URL ||
  'https://diamond-sports-api-demo-s2.daimond-api.site';


// =====================================
// IP WHITELIST - NEW CODE
// =====================================

// Yahan apne clients ke actual public IP daalo
const ALLOWED_IPS = [
  
  "64.227.139.183",
  "148.113.47.67", // indore
  "200.97.175.210", // my server
  "62.72.58.167",// nitin pandit
  "191.45.14.156", // mine new ip 4 core
  // "62.72.58.167",
  // "172.105.63.22",
  // "187.126.119.137",

  // "93.127.166.19",
  // "139.59.88.251",// payment done gamesx
  // "201.18.209.214",
  // "66.116.254.114"
  "143.244.140.154", // 10 days demo all pannel exch
  // "187.127.149.168",
  // "201.18.209.214", // natraj payment pending
  // "66.116.254.114",
  // "187.127.169.19"
 "47.15.74.9", // my public ip
//  "45.195.243.75",
//  "103.7.81.242",
//  "45.11.57.42",
 "156.67.104.94", // khelmantra 
//  "161.97.179.118",
  "127.0.0.1",
  "::1",
  "200.97.184.226", // dhamka365 done 7 days  29 nov 2026
  // "45.11.57.42", // from girl bhopal
  // "2.25.64.176",
  // "18.215.189.150", // sub domain date 1 dec 2026
  "81.92.219.206",// delhi ip
  // "45.126.163.10",// xingobets
  "77.216.134.102", // vegasbook
  "189.72.155.128",//lime999
  // "187.127.139.185",// bsix
  // "192.168.0.102",//local ip
  // "193.27.90.222",// api only
  "45.138.50.191", // all panel 1
  "51.79.199.5" ,//queen 
  // "148.113.43.3",//satish
  // "189.12.112.89",
  "5.223.57.208",//sevenbet
  // "45.13.237.132",// api.bet
  // "193.27.90.222",// new lead
  // "156.67.100.79", 
  // "43.231.58.43",
  "148.113.9.46",// moru bet
"191.215.50.241",// mine 16k
// "103.124.13.109",// newww
// "212.47.79.198",// codequore
// "65.20.75.106", // mine indore
// "155.121.231.3",
// "155.121.231.4",
// "155.121.231.5",
// "188.166.234.228",


"3.232.170.184", // skymiri
"200.97.186.103", // done farzod bhopal 
// "187.127.139.185",// jackpot 21 dec 2026
// "13.140.163.77", // tarzan ''
// "200.97.186.103", // indore new lead 
"147.93.157.227",// big play 15 DAY 23 DEC

"155.121.226.3",
 "155.121.226.4",
"155.121.226.5", //betrao365
"212.47.79.198", // codeqoure
"13.140.163.77", //tarzan only sport
// "13.200.124.154",// demo 2 days 29 dec 2026 dwk
"88.222.245.6",//lime999
"160.187.5.65",// new1
"13.140.57.165",// new2 
"45.126.163.10",// exchange 16



  
];

function ipWhitelist(req, res, next) {
  let clientIP = req.socket.remoteAddress || '';

  // IPv4-mapped IPv6 normalize
  if (clientIP.startsWith('::ffff:')) {
    clientIP = clientIP.slice(7);
  }

  if (
    !net.isIP(clientIP) ||
    !ALLOWED_IPS.includes(clientIP)
  ) {
    console.log(
      `[IP BLOCKED] ${clientIP} | ${req.method} ${req.originalUrl}`
    );

    return res.status(403).json({
      success: false,
      message: 'Access Denied: IP not whitelisted'
    });
  }

  next();
}

// Protect all sportapi and casinoapi endpoints
app.use(['/sportapi', '/casinoapi'], ipWhitelist);


// =====================================
// UPSTREAM CONNECTIONS
// =====================================

// Keep connections alive to reduce upstream TCP churn.
const upstream = axios.create({
  httpAgent: new http.Agent({
    keepAlive: true,
    maxSockets: 512
  }),

  httpsAgent: new https.Agent({
    keepAlive: true,
    maxSockets: 512
  })
});


// =====================================
// REDIS
// =====================================

const redis = createClient({
  url:
    process.env.REDIS_URL ||
    'redis://127.0.0.1:6379',

  socket: {
    reconnectStrategy: (retries) =>
      Math.min(100 * retries, 2000)
  }
});

redis.on('error', (error) =>
  console.error('Redis:', error.message)
);

redis.connect().catch((error) =>
  console.error('Redis connect:', error.message)
);


// =====================================
// CACHE HELPERS
// =====================================

const localPending = new Map();

const sleep = (ms) =>
  new Promise((resolve) => setTimeout(resolve, ms));

const cacheKey = (route, values) =>
  `sportapi:v1:${route}:${JSON.stringify(
    values.map(String)
  )}`;

const RELEASE_LOCK = `
if redis.call('GET', KEYS[1]) == ARGV[1]
then
  return redis.call('DEL', KEYS[1])
else
  return 0
end
`;


async function getCache(key) {
  if (!redis.isReady) return null;

  try {
    const raw = await redis.get(key);

    return raw === null
      ? null
      : JSON.parse(raw);

  } catch (error) {
    console.error('Redis get:', error.message);
    return null;
  }
}


async function setCache(key, result, ttlMs) {
  if (!redis.isReady) return;

  try {
    await redis.set(
      key,
      JSON.stringify(result),
      { PX: ttlMs }
    );

  } catch (error) {
    console.error('Redis set:', error.message);
  }
}


async function releaseLock(key, token) {
  if (!redis.isReady) return;

  try {
    await redis.eval(RELEASE_LOCK, {
      keys: [key],
      arguments: [token]
    });

  } catch (error) {
    console.error('Redis unlock:', error.message);
  }
}


// =====================================
// UPSTREAM REQUEST
// =====================================

async function requestUpstream(url, options = {}) {
  try {
    const response = await upstream.get(
      url,
      options
    );

    return {
      status: 200,
      body: response.data,
      success: true
    };

  } catch (error) {
    console.error(
      `Error fetching ${url}:`,
      error.message
    );

    return {
      status: error.response?.status || 500,

      body: {
        error:
          error.response?.data ||
          'Internal Server Error'
      },

      success: false
    };
  }
}


// =====================================
// CACHED REQUEST
// =====================================

async function cachedRequest(key, ttlMs, loader) {
  const cached = await getCache(key);

  if (cached !== null) return cached;

  if (localPending.has(key)) {
    return localPending.get(key);
  }

  const work = (async () => {

    if (!redis.isReady) {
      return loader();
    }

    const lockKey = `${key}:lock`;
    const token = crypto.randomUUID();
    const deadline = Date.now() + 3500;

    try {
      while (
        Date.now() < deadline &&
        redis.isReady
      ) {
        const acquired = await redis.set(
          lockKey,
          token,
          {
            NX: true,
            PX: 10000
          }
        );

        if (acquired === 'OK') {
          try {
            const checkAgain =
              await getCache(key);

            if (checkAgain !== null) {
              return checkAgain;
            }

            const result = await loader();

            if (result.success) {
              await setCache(
                key,
                result,
                ttlMs
              );
            }

            return result;

          } finally {
            await releaseLock(
              lockKey,
              token
            );
          }
        }

        await sleep(25);

        const populated =
          await getCache(key);

        if (populated !== null) {
          return populated;
        }
      }

    } catch (error) {
      console.error(
        'Redis lock:',
        error.message
      );
    }

    return loader();

  })();

  localPending.set(key, work);

  try {
    return await work;

  } finally {
    if (localPending.get(key) === work) {
      localPending.delete(key);
    }
  }
}


// =====================================
// RESPONSE HELPERS
// =====================================

const sendResult = (res, result) =>
  res.status(result.status).json(result.body);

const fetchFromApi = async (
  path,
  params,
  res
) => {
  const result = await requestUpstream(
    `${API_BASE_URL}${path}`,
    {
      headers: HEADERS,
      params
    }
  );

  return sendResult(res, result);
};


// =====================================
// 1. GET /sportapi
// =====================================

app.get('/sportapi', async (req, res) =>
  fetchFromApi('', {}, res)
);

// app.get('/casinoapi', async (req, res) =>
//   fetchFromApi('', {}, res)
// );

// =====================================
// 2. GET /sportapi/match-list
// =====================================

// app.get('/sportapi/match-list', async (req, res) => {
//   try {
//     const { sportsid } = req.query;

//     if (!sportsid) {
//       return res.status(400).json({
//         error:
//           'sportsid query parameter is required'
//       });
//     }

//     // 1. Get Diamond matches
//     const diamondResponse = await upstream.get(
//       `${API_BASE_URL}/matches`,
//       {
//         headers: HEADERS,
//         params: { sportsid }
//       }
//     );

//     const diamondData = diamondResponse.data;

//     // 2. Get Betfair matches
//     const betfairResponse = await upstream.get(
//       BETFAIR_MATCHES_URL,
//       {
//         timeout: 5000
//       }
//     );

//     // Betfair t1 + t2 combine
//     const betfairMatches = [
//       ...(betfairResponse.data?.data?.t1 || []),
//       ...(betfairResponse.data?.data?.t2 || [])
//     ];

//     // 3. Create Betfair maps
//     const betfairGmidMap = new Map();
//     const betfairNameMap = new Map();

//     betfairMatches.forEach((bf) => {
//       const gmid = String(
//         bf?.gmid ?? ''
//       ).trim();

//       const eventid = String(
//         bf?.eventid ?? ''
//       ).trim();

//       const name = String(
//         bf?.ename ||
//         bf?.eventName ||
//         ''
//       )
//         .trim()
//         .toLowerCase();

//       if (gmid && eventid) {
//         betfairGmidMap.set(
//           gmid,
//           eventid
//         );
//       }

//       if (name && eventid) {
//         betfairNameMap.set(
//           name,
//           eventid
//         );
//       }
//     });

//     // 4. Diamond t1 + t2 combine
//     const diamondMatches = [
//       ...(diamondData?.data?.t1 || []),
//       ...(diamondData?.data?.t2 || [])
//     ];

//     // 5. Add btid to ALL matches
//     diamondMatches.forEach((diamond) => {
//       const diamondGmid = String(
//         diamond?.gmid ?? ''
//       ).trim();

//       // First: Match by gmid
//       let btid =
//         betfairGmidMap.get(diamondGmid);

//       // Second: Match by name
//       if (!btid) {
//         const diamondName = String(
//           diamond?.ename ||
//           diamond?.eventName ||
//           ''
//         )
//           .trim()
//           .toLowerCase();

//         btid =
//           betfairNameMap.get(diamondName);
//       }

//       diamond.btid = btid || '';
//     });

//     // 6. Return original structure
//     return res.status(200).json(
//       diamondData
//     );

//   } catch (error) {
//     console.error(
//       'Error fetching match-list:',
//       error.response?.data ||
//       error.message
//     );

//     return res.status(
//       error.response?.status || 500
//     ).json({
//       error:
//         error.response?.data ||
//         'Internal Server Error'
//     });
//   }
// });



// app.get('/sportapi/match-list', async (req, res) => {
//   try {
//     const { sportsid } = req.query;

//     if (!sportsid) {
//       return res.status(400).json({
//         error: 'sportsid query parameter is required'
//       });
//     }

//     // 1. Get Diamond matches
//     const diamondResponse = await upstream.get(
//       `${API_BASE_URL}/matches`,
//       {
//         headers: HEADERS,
//         params: { sportsid }
//       }
//     );

//     const diamondData = diamondResponse.data;

//     // 2. Get Diamond matches
//     const diamondMatches = [
//       ...(diamondData?.data?.t1 || []),
//       ...(diamondData?.data?.t2 || [])
//     ];

//     // Default btid for all matches
//     diamondMatches.forEach((match) => {
//       match.btid = '';
//     });

//     // 3. Fetch Betfair API separately
//     try {
//       const betfairResponse = await upstream.get(
//         BETFAIR_MATCHES_URL,
//         {
//           timeout: 5000
//         }
//       );

//       const betfairMatches = [
//         ...(betfairResponse.data?.data?.t1 || []),
//         ...(betfairResponse.data?.data?.t2 || [])
//       ];

//       // 4. Create Betfair maps
//       const betfairGmidMap = new Map();
//       const betfairNameMap = new Map();

//       betfairMatches.forEach((bf) => {
//         const gmid = String(
//           bf?.gmid ?? ''
//         ).trim();

//         const eventid = String(
//           bf?.eventid ?? ''
//         ).trim();

//         const name = String(
//           bf?.ename || bf?.eventName || ''
//         ).trim().toLowerCase();

//         if (gmid && eventid) {
//           betfairGmidMap.set(gmid, eventid);
//         }

//         if (name && eventid) {
//           betfairNameMap.set(name, eventid);
//         }
//       });

//       // 5. Match Betfair IDs
//       diamondMatches.forEach((diamond) => {
//         const diamondGmid = String(
//           diamond?.gmid ?? ''
//         ).trim();

//         let btid = betfairGmidMap.get(diamondGmid);

//         if (!btid) {
//           const diamondName = String(
//             diamond?.ename ||
//             diamond?.eventName ||
//             ''
//           ).trim().toLowerCase();

//           btid = betfairNameMap.get(diamondName);
//         }

//         diamond.btid = btid || '';
//       });

//     } catch (betfairError) {
//       // Betfair failure should not stop Diamond data
//       console.error(
//         'Betfair API failed:',
//         betfairError.message
//       );
//     }

//     // 6. Always return Diamond data
//     return res.status(200).json(diamondData);

//   } catch (error) {
//     console.error(
//       'Diamond API Error:',
//       error.response?.data || error.message
//     );

//     return res.status(
//       error.response?.status || 500
//     ).json({
//       error:
//         error.response?.data ||
//         'Internal Server Error'
//     });
//   }
// });
  const PRIVATE_DATA_KEY = "JSSSGHFHNSHHOKJLKLHK";



const MATCH_LIST_URL =
  "https://diamond-sports-api-demo-s2.daimond-api.site/highlighthomePrivate";

app.get("/sportapi/match-list", async (req, res) => {
  try {
    const { sportsid } = req.query;

    if (!sportsid) {
      return res.status(400).json({
        error: "sportsid query parameter is required",
      });
    }

    // sportsid = etid
    const diamondResponse = await upstream.get(
      MATCH_LIST_URL,
      {
        params: {
          key: PRIVATE_DATA_KEY || "",
          etid: sportsid,
          key1:PRIVATE_DATA_KEY|| "",
        },
        timeout: 5000,
      }
    );

    const diamondData = diamondResponse.data.data;

    const diamondMatches = [
      ...(diamondData?.data?.t1 || []),
      ...(diamondData?.data?.t2 || []),
    ];

    diamondMatches.forEach((match) => {
      match.btid = "";
    });

    // Betfair btid matching
    try {
      const betfairResponse = await upstream.get(
        BETFAIR_MATCHES_URL,
        { timeout: 5000 }
      );

      const betfairMatches = [
        ...(betfairResponse.data?.data?.t1 || []),
        ...(betfairResponse.data?.data?.t2 || []),
      ];

      const betfairGmidMap = new Map();
      const betfairNameMap = new Map();

      betfairMatches.forEach((bf) => {
        const gmid = String(bf?.gmid ?? "").trim();
        const eventid = String(bf?.eventid ?? "").trim();

        const name = String(
          bf?.ename || bf?.eventName || ""
        ).trim().toLowerCase();

        if (gmid && eventid) {
          betfairGmidMap.set(gmid, eventid);
        }

        if (name && eventid) {
          betfairNameMap.set(name, eventid);
        }
      });

      diamondMatches.forEach((diamond) => {
        const gmid = String(
          diamond?.gmid ?? ""
        ).trim();

        let btid = betfairGmidMap.get(gmid);

        if (!btid) {
          const name = String(
            diamond?.ename ||
            diamond?.eventName ||
            ""
          ).trim().toLowerCase();

          btid = betfairNameMap.get(name);
        }

        diamond.btid = btid || "";
      });

    } catch (betfairError) {
      console.error(
        "Betfair API failed:",
        betfairError.message
      );
    }

    return res.status(200).json(diamondData);

  } catch (error) {
    console.error(
      "Match List Error:",
      error.response?.data || error.message
    );

    return res.status(
      error.response?.status || 500
    ).json({
      error:
        error.response?.data ||
        "Internal Server Error",
    });
  }
});



// =====================================
// 3. GET /sportapi/privateData
// Cache: 600ms
// =====================================

const PRIVATE_DATA_URL =
  "https://diamond-sports-api-demo-s2.daimond-api.site/gamedataPrivate";

// const PRIVATE_DATA_KEY = "JSSSGHFHNSHHOKJLKLHK";

// app.get('/sportapi/privateData', async (req, res) => {
//   const {
//     marketId,
//     gmid,
//     sportsid
//   } = req.query;

//   if (!marketId || !gmid || !sportsid) {
//     return res.status(400).json({
//       error:
//         'marketId, gmid, and sportsid query parameters are required'
//     });
//   }

//   const key = cacheKey(
//     'privateData',
//     [gmid, sportsid]
//   );

//   // const result = await cachedRequest(
//   //   key,
//   //   600,
//   //   () =>
//   //     requestUpstream(
//   //       `${API_BASE_URL}/odds`,
//   //       {
//   //         headers: HEADERS,
//   //         params: {
//   //           marketId,
//   //           gmid,
//   //           sportsid
//   //         }
//   //       }
//   //     )
//   // );

//   const result = await axios.get(`https://diamond-sports-api-demo-s2.daimond-api.site/gamedataPrivate?key=JSSSGHFHNSHHOKJLKLHK&gmid=${gmid}&etid=${sportsid}`)


//   return sendResult(res, result);
// });


// =====================================
// 4. GET /sportapi/sportsResult
// Cache: 1000ms
// =====================================

// =====================================
// GET /sportapi/privateData
// NEW UPSTREAM ONLY
// REDIS CACHE: 600ms
// =====================================

app.get("/sportapi/privateData", async (req, res) => {
  try {
    const { marketId, gmid, sportsid } = req.query;

    if (!marketId || !gmid || !sportsid) {
      return res.status(400).json({
        error:
          "marketId, gmid, and sportsid query parameters are required",
      });
    }

    const key = cacheKey("privateData", [
      gmid,
      sportsid,
    ]);

    const result = await cachedRequest(
      key,
      600,
      () =>
        requestUpstream(PRIVATE_DATA_URL, {
          params: {
            key: PRIVATE_DATA_KEY,
            gmid,
            etid: sportsid,
          },
          timeout: 5000,
        })
    );

    return sendResult(res, result);
  } catch (error) {
    console.error(
      "PrivateData Error:",
      error.message
    );

    return res.status(500).json({
      error: "Internal Server Error",
    });
  }
});



// app.get('/sportapi/sportsResult', async (req, res) => {
//   const {
//     sportsid,
//     gmid
//   } = req.query;

//   if (!sportsid || !gmid) {
//     return res.status(400).json({
//       error:
//         'sportsid and gmid query parameters are required'
//     });
//   }

//   const key = cacheKey(
//     'sportsResult',
//     [gmid, sportsid]
//   );

//   const result = await cachedRequest(
//     key,
//     1000,
//     () =>
//       requestUpstream(
//         `${API_BASE_URL}/market-result`,
//         {
//           headers: HEADERS,
//           params: {
//             sportsid,
//             gmid
//           }
//         }
//       )
//   );

//   return sendResult(res, result);
// });


// =====================================
// 5. GET /sportapi/tv1/sports
// Uncached
// =====================================




const SPORTS_RESULT_URL =
  "https://diamond-result.daimond-api.site/get_result";

app.get("/sportapi/sportsResult", async (req, res) => {
  try {
    const { sportsid, gmid } = req.query;

    if (!sportsid || !gmid) {
      return res.status(400).json({
        error:
          "sportsid and gmid query parameters are required",
      });
    }

    const key = cacheKey("sportsResultV2", [
      gmid,
      sportsid,
    ]);

    const result = await cachedRequest(
      key,
      1000,
      () =>
        requestUpstream(SPORTS_RESULT_URL, {
          params: {
            sid: sportsid,
            etid: sportsid,
            gmid: gmid,
            key: PRIVATE_DATA_KEY || "",
          },
          timeout: 5000,
        })
    );

    return sendResult(res, result);

  } catch (error) {
    console.error(
      "Sports Result Error:",
      error.message
    );

    return res.status(500).json({
      error: "Internal Server Error",
    });
  }
});


app.get('/data/v1', async (req, res) => {
  const {
    sportsid,
    gmid
  } = req.query;

  if (!sportsid || !gmid) {
    return res.status(400).json({
      error:
        'sportsid and gmid query parameters are required'
    });
  }
const data = await axios.get(`https://diamond-sports-api-demo-s2.daimond-api.site/gamedataPrivate?key=JSSSGHFHNSHHOKJLKLHK&gmid=${gmid}&etid=${sportsid}`)
 res.status(200).json(data.data)
});

app.get('/sportapi/tv1/sports', async (req, res) => {
  const {
    sportsid,
    gmid
  } = req.query;

  if (!sportsid || !gmid) {
    return res.status(400).json({
      error:
        'sportsid and gmid query parameters are required'
    });
  }

  return fetchFromApi(
    '/tv1/sports',
    {
      sportsid,
      gmid
    },
    res
  );
});


// =====================================
// 6. GET /casinoapi/casinoResult
// Cache: 1000ms
// =====================================

// app.get('/casinoapi/casinoResult', async (req, res) => {
//   const {
//     gtype,
//     mid
//   } = req.query;

//   if (!gtype || !mid) {
//     return res.status(400).json({
//       error:
//         'gtype and mid query parameters are required'
//     });
//   }

//   const key = cacheKey(
//     'casinoResult',
//     [gtype, mid]
//   );

//   const result = await cachedRequest(
//     key,
//     1000,
//     () =>
//       requestUpstream(
//         `${CASINO_BASE_URL}/result-details`,
//         {
//           headers: HEADERS,
//           params: {
//             gtype,
//             mid
//           }
//         }
//       )
//   );

//   return sendResult(res, result);
// });


// =====================================
// CASINO DETAIL RESULT API
// Redis Cache: 1000ms
// =====================================

const NEW_CASINO_BASE_URL =
  "https://diamond-casino-api-demo-s2.daimond-api.site";


app.get("/casinoapi/casinoResult", async (req, res) => {
  try {
    const { gtype, mid } = req.query;

    if (!gtype || !mid) {
      return res.status(400).json({
        error: "gtype and mid query parameters are required",
      });
    }

    const key = cacheKey("casinoResultV2", [
      gtype,
      mid,
    ]);

    const result = await cachedRequest(
      key,
      1000,
      () =>
        requestUpstream(
          `${NEW_CASINO_BASE_URL}/detail_casino_results`,
          {
            params: {
              key: PRIVATE_DATA_KEY,
              mid,
              gtype,
              key1: PRIVATE_DATA_KEY,
            },
            timeout: 5000,
          }
        )
    );

    return sendResult(res, result);

  } catch (error) {
    console.error(
      "Casino Result Error:",
      error.message
    );

    return res.status(500).json({
      error: "Internal Server Error",
    });
  }
});


// =====================================
// 7. GET /casinoapi/casinoData
// Cache: 600ms
// =====================================

app.get('/casinoapi/casinoData2', async (req, res) => {
  const { gtype } = req.query;

  if (!gtype) {
    return res.status(400).json({
      error:
        'gtype query parameter is required'
    });
  }

  const key = cacheKey(
    'casinoData',
    [gtype]
  );

  const result = await cachedRequest(
    key,
    600,
    () =>
      requestUpstream(
        `${CASINO_BASE_URL}/data`,
        {
          headers: HEADERS,
          params: {
            gtype
          }
        }
      )
  );

  return sendResult(res, result);
});



// =====================================
// CASINO DATA API
// Live Casino Data + Last Results
// Redis Cache: 600ms
// =====================================

// Axios already imported in your file
// const axios = require("axios");


app.get("/casinoapi/casinoData", async (req, res) => {
  try {
    const { gtype } = req.query;

    if (!gtype) {
      return res.status(400).json({
        error: "gtype is required",
      });
    }

    // Direct Casino Data API
    const casinoDataPromise = axios.get(
      `${NEW_CASINO_BASE_URL}/casino/data`,
      {
        params: {
          key: PRIVATE_DATA_KEY,
          gtype: gtype,
          key1: PRIVATE_DATA_KEY,
        },
        timeout: 10000,
      }
    );

    // Direct Casino Last Results API
    const lastResultsPromise = axios.get(
      `${NEW_CASINO_BASE_URL}/casino/lastresultsnew`,
      {
        params: {
          key: PRIVATE_DATA_KEY,
          gType: gtype,
          key1: PRIVATE_DATA_KEY,
        },
        timeout: 10000,
      }
    );

    // Dono API independently execute hongi
    const [casinoDataResult, lastResultsResult] =
      await Promise.allSettled([
        casinoDataPromise,
        lastResultsPromise,
      ]);

    if (casinoDataResult.status === "rejected") {
      const error = casinoDataResult.reason;

      console.error("Casino Data Error:", {
        status: error.response?.status,
        url: error.config?.url,
        response: error.response?.data,
      });

      return res.status(error.response?.status || 502).json({
        error: "Casino Data API failed",
        status: error.response?.status || 502,
      });
    }

    let lastResultsData = {};

    if (lastResultsResult.status === "fulfilled") {
      lastResultsData =
        lastResultsResult.value.data?.data ?? {};
    } else {
      const error = lastResultsResult.reason;

      console.error("Casino Last Results Error:", {
        status: error.response?.status,
        url: error.config?.url,
        response: error.response?.data?.data,
      });
    }

    // Final JSON Response
    return res.status(200).json({
      data: casinoDataResult.value.data,
      results: {
        data: lastResultsData,
      },
    });

  } catch (error) {
    console.error("Casino API Error:", error.message);

    return res.status(500).json({
      error: "Internal Server Error",
    });
  }
});

// =====================================
// CASINO DATA API
// Live Casino Data + Last Results
// Redis Cache: 600ms
// =====================================

// const NEW_CASINO_BASE_URL =
//   "https://diamond-sports-api-demo-s2.daimond-api.site";

// app.get("/casinoapi/casinoData", async (req, res) => {
//   try {
//     const { gtype } = req.query;

//     if (!gtype) {
//       return res.status(400).json({
//         error: "gtype query parameter is required",
//       });
//     }

//     const key = cacheKey("casinoDataV2", [gtype]);

//     const result = await cachedRequest(key, 600, async () => {
//       try {
//         const params = {
//           key: PRIVATE_DATA_KEY,
//           gtype,
//           key1: PRIVATE_DATA_KEY,
//         };

//         // Both APIs call in parallel
//         const [tableDataResponse, lastResultResponse] =
//           await Promise.all([
//             upstream.get(
//               `${NEW_CASINO_BASE_URL}/casino/data`,
//               {
//                 params,
//                 timeout: 5000,
//               }
//             ),

//             upstream.get(
//               `${NEW_CASINO_BASE_URL}/casino/lastresultsnew`,
//               {
//                 params: {
//                   key: PRIVATE_DATA_KEY,
//                   gType: gtype,
//                   key1: PRIVATE_DATA_KEY,
//                 },
//                 timeout: 5000,
//               }
//             ),
//           ]);

//         // Preserve original casino data structure
//         const responseData = {
//           ...tableDataResponse.data,

//           results: {
//             data: lastResultResponse?.data?.data,
//           },
//         };

//         return {
//           status: 200,
//           body: responseData,
//           success: true,
//         };

//       } catch (error) {
//         console.error(
//           "Casino Data Error:",
//           error.response?.data || error.message
//         );

//         return {
//           status: error.response?.status || 500,
//           body: {
//             error:
//               error.response?.data ||
//               "Internal Server Error",
//           },
//           success: false,
//         };
//       }
//     });

//     return sendResult(res, result);

//   } catch (error) {
//     console.error("Casino Data Error:", error.message);

//     return res.status(500).json({
//       error: "Internal Server Error",
//     });
//   }
// });

// =====================================
// START SERVER
// =====================================

app.listen(PORT, () => {
  console.log(
    `Server running locally on http://localhost:${PORT} (PID ${process.pid})`
  );
});
