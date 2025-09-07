const express = require('express');
const cors = require('cors');
const puppeteer = require('puppeteer');

const app = express();
const PORT = 3001;

// Middleware
app.use(cors());
app.use(express.json());

// Utility function for waiting with timeout
async function waitForSelector(page, selector, timeout = 10000) {
  try {
    await page.waitForSelector(selector, { timeout });
    return true;
  } catch (error) {
    console.log(`Selector "${selector}" bulunamadı (timeout: ${timeout}ms)`);
    return false;
  }
}

// Utility function for waiting for page to be ready
async function waitForPageReady(page) {
  try {
    await Promise.race([
      page.waitForSelector('body', { timeout: 5000 }),
      page.waitForLoadState?.('networkidle', { timeout: 5000 }) || Promise.resolve()
    ]);
  } catch (error) {
    console.log('Sayfa hazır olma kontrolü timeout, devam ediliyor...');
  }
}

// Güvenli element click fonksiyonu
async function safeClick(page, selector, maxRetries = 3, delay = 1000) {
  for (let i = 0; i < maxRetries; i++) {
    try {
      // Elementi bekle
      await page.waitForSelector(selector, { visible: true, timeout: 5000 });
      
      // Element hala DOM'da mı kontrol et
      const isElementValid = await page.evaluate(selector => {
        const el = document.querySelector(selector);
        return el && el.isConnected && !el.disabled;
      }, selector);
      
      if (!isElementValid) {
        throw new Error('Element geçersiz veya bağlantısız');
      }
      
      // Direct click kullan
      await page.click(selector);
      console.log(`Click başarılı: ${selector}`);
      return true;
      
    } catch (error) {
      console.log(`Click denemesi ${i + 1}/${maxRetries} başarısız (${selector}):`, error.message);
      
      if (i === maxRetries - 1) {
        throw new Error(`${maxRetries} deneme sonrası başarısız: ${error.message}`);
      }
      
      // Retry öncesi bekleme
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
}

// Güvenli type fonksiyonu
async function safeType(page, selector, text, options = {}) {
  const { maxRetries = 3, delay = 1000, clearFirst = true } = options;
  
  for (let i = 0; i < maxRetries; i++) {
    try {
      await page.waitForSelector(selector, { visible: true, timeout: 5000 });
      
      // Element durumunu kontrol et
      const isElementValid = await page.evaluate(selector => {
        const el = document.querySelector(selector);
        return el && el.isConnected && !el.disabled;
      }, selector);
      
      if (!isElementValid) {
        throw new Error('Input element geçersiz');
      }
      
      if (clearFirst) {
        // Input'u temizle
        await page.click(selector);
        await page.evaluate(selector => {
          const input = document.querySelector(selector);
          if (input) {
            input.value = '';
            input.focus();
          }
        }, selector);
      }
      
      await page.type(selector, text, { delay: 20 });
      console.log(`Type başarılı: ${selector} = "${text}"`);
      return true;
      
    } catch (error) {
      console.log(`Type denemesi ${i + 1}/${maxRetries} başarısız (${selector}):`, error.message);
      
      if (i === maxRetries - 1) {
        throw new Error(`Type işlemi başarısız: ${error.message}`);
      }
      
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
}

async function clickAcikEmirler(page) {
  try {
    // "Açık emirler" text'ini içeren tab'ı bul ve tıkla
    const clicked = await page.evaluate(() => {
      const tabItems = document.querySelectorAll('.p-tab__item');
      
      for (let tab of tabItems) {
        const textElement = tab.querySelector('.p-tab__item--text');
        if (textElement && textElement.textContent.trim() === 'Açık emirler') {
          // Tab'ın kendisine veya container'ına tıkla
          const clickTarget = tab.querySelector('.p-tab__item--container') || tab;
          if (clickTarget && clickTarget.isConnected) {
            clickTarget.click();
            return true;
          }
        }
      }
      return false;
    });
    
    if (clicked) {
      console.log('✅ Açık emirler tab\'ına başarıyla tıklandı');
      return true;
    } else {
      throw new Error('Açık emirler tab\'ı bulunamadı');
    }
  } catch (error) {
    console.error('Açık emirler tab tıklama hatası:', error.message);
    return false;
  }
}

// Puppeteer fonksiyonu
async function executeTrade(config) {
  let browser;
  let paribuPage;
  
  try {
    console.log('Trade başlatılıyor:', config);
    
    // Mevcut Chrome instance'ına bağlan
    browser = await puppeteer.connect({
      browserURL: 'http://localhost:9222',
      defaultViewport: null
    });

    // Mevcut sayfaları al
    const pages = await browser.pages();
    console.log(`Toplam ${pages.length} sayfa bulundu`);

    // Paribu sayfasını bul
    paribuPage = pages.find(page => 
      page.url().includes('paribu.com/markets')
    );

    let isInCoinDetailPage = false;
    if (!paribuPage) {
      console.log('Paribu sayfası bulunamadı, yeni sekme açılıyor...');
      paribuPage = await browser.newPage();
      await paribuPage.goto('https://www.paribu.com/markets');
    } else {
      console.log('Paribu sayfası bulundu:', paribuPage.url());
      if (!paribuPage.url().endsWith('/markets') && paribuPage.url().includes('/markets')) {
        isInCoinDetailPage = true;
        console.log('Coin detay sayfasındayız');
      } else {
        await paribuPage.goto('https://www.paribu.com/markets', { waitUntil: 'networkidle2' });
        console.log('ana markets sayfasına yönlendiriliyor...');
      }
    }

    // Sayfayı yeniden bul (goto sonrası reference değişebilir)
    const updatedPages = await browser.pages();
    paribuPage = updatedPages.find(page => 
      page.url().includes('paribu.com/markets')
    );

    if (!paribuPage) {
      throw new Error('Paribu sayfası referansı kaybedildi');
    }

    // Sayfayı öne getir
    await paribuPage.bringToFront();

    // Sayfanın tamamen yüklenmesini bekle
    await waitForPageReady(paribuPage);

    if(!isInCoinDetailPage) {
      // Arama input elementini güvenli şekilde kullan
      if (await waitForSelector(paribuPage, 'input.p-search-input__field', 5000)) {
        await safeClick(paribuPage, 'input.p-search-input__field');
        await safeType(paribuPage, 'input.p-search-input__field', config.coinSymbol, { delay: 50 });
        console.log(`✅ Arama inputuna "${config.coinSymbol}" yazıldı`);
      } else {
        console.log('⚠️ Arama inputu bulunamadı');
      }
      
      // Login kontrolü
      const isLoggedIn = await paribuPage.evaluate(() => {
        return !document.querySelector('[data-testid="login-button"]') ||
              document.querySelector('[data-testid="user-menu"]') !== null;
      });

      if (!isLoggedIn) {
        throw new Error('Kullanıcı giriş yapmamış');
      }

      console.log('✅ Kullanıcı giriş yapmış durumda');
      console.log(`${config.coinSymbol} coini aranıyor...`);
      
      // Market listesinin yüklenmesini bekle
      if (!await waitForSelector(paribuPage, '.market-list__item')) {
        throw new Error('Market listesi yüklenemedi');
      }
      
      // Coin'i bul ve tıkla (öncelik /TL paritesinde)
      const clicked = await paribuPage.evaluate((symbol) => {
        const marketItems = document.querySelectorAll('a.market-list__item');
        let matchingItems = [];
        
        // Önce eşleşen tüm coin'leri bul
        for (let item of marketItems) {
          const coinSpan = item.querySelector('span.f-body-14-medium.t-fg-primary');
          
          if (coinSpan && coinSpan.textContent.trim().toUpperCase() === symbol.toUpperCase()) {
            const pairSpan = item.querySelector('span.pairs');
            const pairText = pairSpan ? pairSpan.textContent.trim() : '';
            
            matchingItems.push({
              element: item,
              pair: pairText,
              href: item.href
            });
          }
        }
        
        if (matchingItems.length === 0) {
          return { success: false, reason: 'Coin bulunamadı' };
        }
        
        // Önce /TL paritesini ara
        const tlItem = matchingItems.find(item => item.pair.toUpperCase().includes('/TL'));
        
        if (tlItem) {
          console.log(`${symbol}/TL paritesi seçiliyor...`);
          tlItem.element.click();
          return { success: true, href: tlItem.href, selectedPair: tlItem.pair };
        }
        
        // /TL yoksa ilk eşleşeni seç
        console.log(`${symbol} için /TL paritesi bulunamadı, ${matchingItems[0].pair} seçiliyor...`);
        matchingItems[0].element.click();
        return { success: true, href: matchingItems[0].href, selectedPair: matchingItems[0].pair };
        
      }, config.coinSymbol);
      
      if (!clicked.success) {
        throw new Error(`${config.coinSymbol} coin elementi bulunamadı. ${clicked.reason || ''}`);
      }

      console.log(`✅ ${config.coinSymbol} coin elementine tıklandı (${clicked.selectedPair})`);
      
      // Coin detay sayfasının yüklenmesini bekle
      await paribuPage.waitForFunction(
        () => window.location.pathname.includes('/') && 
              (document.querySelector('#price') || document.querySelector('.order-form')),
        { timeout: 5000 }
      ).catch(() => console.log('Sayfa geçiş kontrolü timeout, devam ediliyor...'));
    }

    // Al butonunu güvenli şekilde tıkla
    const buyButtonClicked = await paribuPage.evaluate(() => {
      const segmentedItems = document.querySelectorAll('.p-segmented-control__item');
      for (let item of segmentedItems) {
        if (item.textContent.trim() === 'Al' && item.isConnected) {
          item.click();
          return true;
        }
      }
      return false;
    });

    if (!buyButtonClicked) {
      throw new Error('Al butonu bulunamadı veya tıklanamadı');
    }
    console.log('✅ Al butonuna tıklandı');

    clickAcikEmirler(paribuPage);

    console.log('Order list kontrol ediliyor...');

    try {
      // Order list'in yüklenmesini bekle
      if (await waitForSelector(paribuPage, '.order-list', 1000)) {
        
        // Mevcut order'ları kontrol et
        const orderExists = await paribuPage.evaluate((coinSymbol) => {
          const orderList = document.querySelector('.order-list');
          if (!orderList || !orderList.isConnected) return { exists: false, reason: 'Order list bulunamadı' };
          
          const orderItems = orderList.querySelectorAll('.order-list__item');
          if (orderItems.length === 0) return { exists: false, reason: 'Hiç order yok' };
          
          // Order item gruplarını kontrol et (her order genellikle birden fazla div içerir)
          const orderRows = [];
          let currentRow = [];
          
          orderItems.forEach(item => {
            if (item.isConnected) {
              currentRow.push(item);
              // Eğer "İptal et" butonu varsa, bu bir order'ın sonu demektir
              if (item.textContent.includes('İptal et')) {
                orderRows.push([...currentRow]);
                currentRow = [];
              }
            }
          });
          
          console.log(`Toplam ${orderRows.length} adet order bulundu`);
          
          // Her order'ı kontrol et
          for (let i = 0; i < orderRows.length; i++) {
            const row = orderRows[i];
            const orderText = row.map(item => item.textContent.trim()).join(' ');
            
            console.log(`Order ${i + 1}:`, orderText);
            
            // Coin symbol'ü ara (genellikle miktar kısmında bulunur)
            const coinPattern = new RegExp(`\\d+\\.?\\d*\\s+${coinSymbol}`, 'i');
            
            if (coinPattern.test(orderText) || orderText.toUpperCase().includes(coinSymbol.toUpperCase())) {
              console.log(`${coinSymbol} için mevcut order bulundu!`);
              
              // İptal et butonunu bul
              const cancelButton = row.find(item => item.isConnected && item.textContent.includes('İptal et'));
              
              if (cancelButton) {
                return { 
                  exists: true, 
                  cancelButton: true,
                  orderText: orderText
                };
              } else {
                return { 
                  exists: true, 
                  cancelButton: false,
                  reason: 'İptal et butonu bulunamadı'
                };
              }
            }
          }
          
          return { exists: false, reason: `${coinSymbol} için order bulunamadı` };
          
        }, config.coinSymbol);
        
        console.log('Order kontrol sonucu:', orderExists);
        
        if (orderExists.exists && orderExists.cancelButton) {
          console.log(`⚠️ ${config.coinSymbol} için mevcut order bulundu, iptal ediliyor...`);
          console.log('Order detayı:', orderExists.orderText);
          
          // İptal et butonuna tıkla
          const cancelClicked = await paribuPage.evaluate((coinSymbol) => {
            const orderList = document.querySelector('.order-list');
            if (!orderList || !orderList.isConnected) return false;
            
            const orderItems = orderList.querySelectorAll('.order-list__item');
            const orderRows = [];
            let currentRow = [];
            
            orderItems.forEach(item => {
              if (item.isConnected) {
                currentRow.push(item);
                if (item.textContent.includes('İptal et')) {
                  orderRows.push([...currentRow]);
                  currentRow = [];
                }
              }
            });
            
            // Coin'e ait order'ı bul ve iptal et
            for (let row of orderRows) {
              const orderText = row.map(item => item.textContent.trim()).join(' ');
              const coinPattern = new RegExp(`\\d+\\.?\\d*\\s+${coinSymbol}`, 'i');
              
              if (coinPattern.test(orderText) || orderText.toUpperCase().includes(coinSymbol.toUpperCase())) {
                const cancelButton = row.find(item => item.isConnected && item.textContent.includes('İptal et'));
                if (cancelButton) {
                  cancelButton.click();
                  return true;
                }
              }
            }
            
            return false;
          }, config.coinSymbol);
          
          if (cancelClicked) {
            console.log('\x1b[33m%s\x1b[0m', '✅ Mevcut order başarıyla iptal edildi');
            
            // İptal işleminin tamamlanmasını bekle
            await paribuPage.waitForFunction(
              (coinSymbol) => {
                const orderList = document.querySelector('.order-list');
                if (!orderList || !orderList.isConnected) return true;
                
                const orderItems = orderList.querySelectorAll('.order-list__item');
                const allText = Array.from(orderItems)
                  .filter(item => item.isConnected)
                  .map(item => item.textContent).join(' ');
                const coinPattern = new RegExp(coinSymbol, 'i');
                
                return !coinPattern.test(allText);
              },
              { timeout: 3000 },
              config.coinSymbol
            ).catch(() => console.log('Order kaldırılma kontrolü timeout, devam ediliyor...'));
            
            // Onay dialog'u varsa confirm et
            try {
              await new Promise(resolve => setTimeout(resolve, 500));
              const confirmButtons = await paribuPage.$$('button');
              for (let btn of confirmButtons) {
                const text = await paribuPage.evaluate(el => el.textContent.trim(), btn);
                if (text.includes('Evet')) {
                  const isConnected = await paribuPage.evaluate(el => el.isConnected, btn);
                  if (isConnected) {
                    await btn.click();
                    console.log('✅ İptal onaylandı');
                    break;
                  }
                }
              }
            } catch (error) {
              console.log('Onay dialog\'u bulunamadı, devam ediliyor...');
            }
            
          } else {
            console.log('⚠️ İptal et butonu tıklanamadı');
          }
          
        } else {
          console.log(`ℹ️ ${config.coinSymbol} için mevcut order bulunamadı, yeni order oluşturulmaya devam ediliyor...`);
          if (orderExists.reason) {
            console.log('Sebep:', orderExists.reason);
          }
        }
      }
    } catch (error) {
      console.log('Order list kontrol hatası (devam ediliyor):', error.message);
    }

    console.log('Order list kontrolü tamamlandı, form doldurulmaya başlanıyor...');

    // Input alanlarına değer girme
    console.log('Form alanları doldurulmaya başlanıyor...');
    
    // Fiyat input'una değer girme - güvenli şekilde
    if (!await waitForSelector(paribuPage, '#price')) {
      throw new Error('Fiyat input\'u bulunamadı');
    }

    const buyPrice = config.price * (100-config.buyPercentage) / 100;
    await safeType(paribuPage, '#price', buyPrice.toString());
    console.log(`✅ Fiyat: ${buyPrice}`);
    
    // Toplam input'una değer girme - güvenli şekilde
    await paribuPage.waitForFunction(
      () => {
        const input = document.querySelector('#total');
        return input && input.isConnected && !input.disabled;
      },
      { timeout: 3000 }
    ).catch(() => console.log('Total input hazır olma kontrolü timeout, devam ediliyor...'));
    
    if (!await waitForSelector(paribuPage, '#total')) {
      throw new Error('Toplam input\'u bulunamadı');
    }
    
    await safeType(paribuPage, '#total', config.amount.toString());
    console.log(`✅ Toplam: ${config.amount}`);
    
    // Submit butonu tıklama - güvenli şekilde
    await paribuPage.waitForFunction(
      () => {
        const btn = document.querySelector('button[type="submit"].p-button');
        return btn && btn.isConnected && !btn.disabled && !btn.classList.contains('p-button--loading');
      },
      { timeout: 3000 }
    ).catch(() => console.log('Submit button hazır olma kontrolü timeout, devam ediliyor...'));
    
    if (await waitForSelector(paribuPage, 'button[type="submit"].p-button')) {
      const buttonText = await paribuPage.evaluate(() => {
        const btn = document.querySelector('button[type="submit"].p-button');
        return btn ? btn.textContent.trim() : '';
      });
      
      console.log(`"${buttonText}" butonuna tıklanıyor...`);
      
      await safeClick(paribuPage, 'button[type="submit"].p-button');
      console.log('\x1b[33m%s\x1b[0m', '✅ Buy işlem tamamlandı!');
      
      // İşlem sonucu kontrolü
      await paribuPage.waitForFunction(
        () => {
          const successMsg = document.querySelector('.success-message');
          const errorMsg = document.querySelector('.error-message');
          const orderList = document.querySelector('.order-list .order-list__item');
          
          return (successMsg && successMsg.isConnected) || 
                 (errorMsg && errorMsg.isConnected) ||
                 (orderList && orderList.isConnected);
        },
        { timeout: 5000 }
      ).catch(() => console.log('İşlem sonucu kontrolü timeout, devam ediliyor...'));
      
    } else {
      throw new Error('Submit butonu bulunamadı');
    }

    // Sat butonunu güvenli şekilde tıkla
    const sellButtonClicked = await paribuPage.evaluate(() => {
      const segmentedItems = document.querySelectorAll('.p-segmented-control__item');
      for (let item of segmentedItems) {
        if (item.textContent.trim() === 'Sat' && item.isConnected) {
          item.click();
          return true;
        }
      }
      return false;
    });

    if (!sellButtonClicked) {
      throw new Error('Sat butonu bulunamadı veya tıklanamadı');
    }
    console.log('✅ Sat butonuna tıklandı');

    // Input alanlarına değer girme
    console.log('Satış form alanları doldurulmaya başlanıyor...');

    // Fiyat input'una değer girme - güvenli şekilde
    if (!await waitForSelector(paribuPage, '#price', 2000)) {
      throw new Error('Satış fiyat input\'u bulunamadı');
    }

    const sellPrice = config.price * (100 - config.sellPercentage) / 100;
    await safeType(paribuPage, '#price', sellPrice.toString());
    console.log(`✅ Satış Fiyatı: ${sellPrice}`);

    // + butonuna güvenli şekilde tıkla
    if (await waitForSelector(paribuPage, '.trade-form__content--item > div:nth-child(2) .i-plus-solid')) {
      await safeClick(paribuPage, '.trade-form__content--item > div:nth-child(2) .i-plus-solid');
      console.log(`✅ + butonuna basarak miktarın tamamı girildi`);
    }

    // Submit butonu tıklama - güvenli şekilde
    await paribuPage.waitForFunction(
      () => {
        const btn = document.querySelector('button[type="submit"].p-button');
        return btn && btn.isConnected && !btn.disabled && !btn.classList.contains('p-button--loading');
      },
      { timeout: 3000 }
    ).catch(() => console.log('Sell submit button hazır olma kontrolü timeout, devam ediliyor...'));
    
    if (await waitForSelector(paribuPage, 'button[type="submit"].p-button')) {
      const buttonText = await paribuPage.evaluate(() => {
        const btn = document.querySelector('button[type="submit"].p-button');
        return btn ? btn.textContent.trim() : '';
      });
      
      console.log(`"${buttonText}" butonuna tıklanıyor...`);
      
      await safeClick(paribuPage, 'button[type="submit"].p-button');
      console.log('\x1b[33m%s\x1b[0m', '✅ Sell işlem tamamlandı!');
    } else {
      throw new Error('Satış submit butonu bulunamadı');
    }

    return {
      success: true,
      message: 'Trade işlemleri başarıyla tamamlandı',
      data: {
        coinSymbol: config.coinSymbol,
        buyPrice: buyPrice,
        sellPrice: sellPrice,
        amount: config.amount
      }
    };
    
  } catch (error) {
    console.error('Trade hatası:', error);
    return {
      success: false,
      message: error.message,
      data: null
    };
  } finally {
    // Browser bağlantısını kapatma (opsiyonel - connection'ı korumak isteyebilirsiniz)
    // if (browser) {
    //   await browser.disconnect();
    // }
  }
}

  
app.post('/api/trade', async (req, res) => {
  try {
    const { amount, coinSymbol, price, buyPercentage, sellPercentage } = req.body;
    
    // Validasyon
    if (!amount || !coinSymbol || !price) {
      return res.status(400).json({
        success: false,
        message: 'amount, coinSymbol ve price alanları gerekli'
      });
    }
    
    const config = {
      coinSymbol: coinSymbol,
      price: price,
      amount: amount,
      buyPercentage: buyPercentage || 0,
      sellPercentage: sellPercentage || 0,
    };
    
    console.log('API isteği alındı:', config);
    
    const result = await executeTrade(config);
    
    if (result.success) {
      res.json(result);
    } else {
      res.status(500).json(result);
    }
    
  } catch (error) {
    console.error('API Hatası:', error);
    res.status(500).json({
      success: false,
      message: 'Sunucu hatası: ' + error.message
    });
  }
});

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', timestamp: new Date().toISOString() });
});

app.listen(PORT, () => {
  console.log(`🚀 Paribu Trade API sunucusu http://localhost:${PORT} adresinde çalışıyor`);
  console.log(`📋 Kullanım: POST /api/trade`);
  console.log(`💡 Chrome remote debugging: http://localhost:9222`);
});