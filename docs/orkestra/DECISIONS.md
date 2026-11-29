# Kararlar

> Sadece senior yazar, sadece İNSAN'ın onayladığı kararlar. Sohbette kalan karar yok sayılır. Önceki kararlar `agents.md`'de; burası 26 Ekim 2026 ve sonrası.

## 2026-11-19 · Doğrulama tekrarını kaldırma

- **Karar:** Görevde değişen davranış sınanır. İnceleyen ajan diff'i ve aynı kaynak/ortama ait geçerli kanıtı kullanır. Tam doğrulama yayın adayında, risk gerekçesiyle gerektiğinde veya kullanıcı istediğinde bir kez yapılır.
- **Uygulama:** [PROJE.md §Doğrulama](PROJE.md#doğrulama). Bu karar önceki zamanlanmış tam doğrulama ve incelemede aynı kabulü tekrar koşma talimatlarının yerine geçer.
- **Onaylayan:** İNSAN

## 2026-10-26 · Orkestra çalışma düzeni
- **Karar:** YunPanel'de iş senior (Claude veya Codex) / junior (Antigravity, 6 yuva) düzeniyle yürür; görev ve kabul kaydı Code Factory yerine orkestradır (`docs/gorevler/`, `tasks/`).
- **Gerekçe:** Durum diskte ve git'te kalsın; araç ya da ekip arkadaşı değişince kaldığı yerden devam edilsin; yapan ile doğrulayan ayrı olsun.
- **Onaylayan:** İNSAN

## 2026-10-26 · Canlı test tek kilitle
- **Karar:** `.28`'e dokunan her iş `sunucu-28` kilidiyle, aynı anda tek ajanla yapılır; ajanlar test kaynaklarını kendi önekleriyle açar ve temizler.
- **Gerekçe:** Paralel kurulum/silme testleri birbirinin verisini bozar.
- **Onaylayan:** İNSAN

## 2026-10-26 · Test zamanı
- **Karar:** Görev tesliminde lint + ilgili birim/API testleri; dalga sonunda tam `verify` (tüm testler, build, `.28` Playwright). "Tamamlandı" yalnız tam doğrulamadan sonra söylenir.
- **Gerekçe:** agents.md "dilim sonunda toplu koşturma" kuralı ile hızlı geri bildirimi birleştirir.
- **Onaylayan:** İNSAN

## 2026-10-26 · Push ve günlük dal
- **Karar:** Junior ajanlar push etmez. Senior değerlendirmeden sonra İNSAN'ın açık onayıyla yalnız aktif dalı push eder; `main`'e asla. Aktif dal günün tarihidir (`DD-MM-YYYY`); yeni günde bir önceki aktif daldan açılır, aktif claim varken değiştirilmez.
- **Gerekçe:** Ekip arkadaşı GitHub'dan devam edebilsin; günlük dal düzeni korunsun.
- **Onaylayan:** İNSAN

## 2026-10-26 · YunPanel iş sırası
- **Karar:** (1) Mevcut özelliklerin hepsi gerçek tarayıcıda, gerçek kullanıcı gibi manuel test edilir ve raporlanır. (2) Mevcut özelliklere mock/sahte API olmadan gerçek senaryo testleri yazılır. (3) Plesk'te sık kullanılıp YunPanel'de olmayan özellikler eklenir; listeyi İNSAN verir.
- **Gerekçe:** 162 Plesk özelliğinden hiçbiri doğrulanmış değil (9 kritik açık, 31 kısmi, 84 incelenmedi); önce gerçek durum ölçülmeli.
- **Onaylayan:** İNSAN

## 2026-10-26 · 1. dalga: manuel test
- **Karar:** "Sonraki faz" ve "Ayrı hat" dışındaki 124 özellik ID'sinin her biri ayrı görevdir; Antigravity kesintisiz yürütür, senior ertesi gün raporları inceler.
- **Hatalar:** Kritik hata (testi engelleyen, veri kaybı/bozulması, güvenlik/tenant sızıntısı, servis çökmesi) bulunduğu an bulgu görevi olur ve düzeltilir. Kritik olmayan hatalar yalnız rapora yazılır; 1. dalga sonunda İNSAN önceliklendirir.
- **Canlı test eşzamanlılığı:** "Canlı test tek kilitle" kararının yerine geçer. `.28`'de aynı anda en fazla 3 ajan (`sunucu-28-1/2/3` kilitleri), her ajan kendi önekli kaynaklarında; sunucu geneli işlemler `sunucu-28-genel` kilidiyle tek ajan.
- **Onaylayan:** İNSAN

## 2026-10-26 · Mevcut testler önce incelenir
- **Karar:** Bir özellik için test varsa önce incelenir ve çalıştırılır. Doğru ve yeterliyse (GEÇERLİ) yeniden yazılmaz, korunur ve yalnız çalıştırılır. YÜZEYSEL, MOCK, YANLIŞ veya KIRMIZI olan düzeltilir; testi olmayan senaryo (EKSİK) yazılır. 1. dalgada her manuel test görevi o özelliğin test envanterini ve sınıflarını rapora yazar ama test dosyasını değiştirmez; 2. dalga bu envanterden üretilir.
- **Gerekçe:** ~1000 test dosyası zaten var; aynı işi tekrar yazmak zaman kaybı. Ama 82 dosyada mock/stub izi var ve audit yüzeysel testler tespit etti; "test var" demek doğru olduğu anlamına gelmez.
- **Onaylayan:** İNSAN

## 2026-10-27 · 1. dalga hız ve token ayarı
- **Karar:** Yuva sayısı 6 → 4 (3 canlı test + 1 inceleme/kritik düzeltme). İnceleme hafif: rapor kontrolü + tek fiziksel kontrol (`curl`/`dig`/SSH okuma); tarayıcıda tekrar yalnız ÇALIŞIYOR raporlarında. Rapor en fazla 80 satır, ekran görüntüsü yalnız hata için. KRİTİK bulgular her zaman sıranın başında (`priority_patterns`).
- **Gerekçe:** İlk gecede 17 görev ~3,5 saat aktif çalışmada bitti, kota bitti (21:05–01:17 boşluk); `.28` 3 kilitle sınırlı olduğu için 6 ajanın ikisi bekleyerek token harcıyordu; raporlar ortalama 33 KB idi; kritik bulgular T800/T801 dosya sırası yüzünden 6 saat bekledi.
- **Onaylayan:** İNSAN

## 2026-10-27 · 1. ve 2. dalga birleşti: Playwright senaryosu ve çekirdek öncelik
- **Karar:** Kalan özellik testleri elle tarayıcı gezintisiyle değil, gerçek panele karşı çalışan Playwright senaryosu (`e2e/ozellik/<id>.spec.js`) yazılıp koşturularak yapılır. Gerçek tarayıcı, panel, API ve host kullanılır; mock yoktur. Bulunan gerçek hata `test.fail` ile işaretlenir. Bu dosyalar 2. dalganın gerçek testleridir. Günlük kullanılan 33 özellik öne alındı (`G1-manuel-test.md` "Öncelikli çekirdek"); diğer 71 özellik sonra gelir. Rapor en fazla 40 satır. İnceleme: senaryoyu oku ve bir kez koştur.
- **Gerekçe:** 14 saatte ~4 saat aktif çalışmayla 20 görev bitti; yapay zekanın tarayıcıyı ekran görüntüsüyle yönetmesi görev başına 30–45 dakika ve yüksek token harcıyordu. Senaryo dosyası hem daha hızlı hem tekrar koşturulabilir.
- **Onaylayan:** İNSAN

## 2026-10-27 · Repodaki Owner parolası
- **Bulgu:** Owner parolası 21-09-2026'dan beri `e2e/helpers.js` ve `e2e/panel.spec.js` içinde açık metindi ve GitHub'a gönderilmişti. Dosyalar artık parolayı ortam değişkeninden ya da `.local/yunpanel-owner-password-only.json`'dan okuyor.
- **Açık:** Parola git geçmişinde kaldığı için `.28` Owner parolası değiştirilmeli ve yeni parola yalnız `.local` dosyasına yazılmalı (İNSAN).

## 2026-10-27 · Gerçek Plesk (.44) için tek salt okunur istisna
- **Karar:** Yalnız senior Claude, Plesk'te olup YunPanel'de olmayan özellikleri çıkarmak için gerçek Plesk paneline (`.44`) bakabilir. Erişim İNSAN'ın kendi açtığı ve giriş yaptığı tarayıcı oturumu üzerinden olur; Claude parola girmez, parola hiçbir dosyada saklanmaz. Yalnız menü, eklenti, ayar ekranı ve özellik listesi okunur; kaydet/uygula/sil/kur/oluştur yapılmaz, müşteri ve site verisi (ad, e-posta, içerik) not edilmez, SSH kullanılmaz.
- **Junior ajanlar:** `.44` yasağı istisnasız sürer (PROJE.md).
- **Onaylayan:** İNSAN

## 2026-11-26 · Kod ve doküman temizliği önce gelir
- **Karar:** Yeni özellikten önce kod ve doküman karmaşası temizlenir. Hedef: clean code, frontend ve backend'de modüler, tekrar kullanılabilir fonksiyon ve bileşenler, aşırı mühendislik olmadan okunabilir ve kolay geliştirilebilir kod. Testler işle paralel yazılır. Görevler `docs/gorevler/temizlik-20261126.md` (T951–T959). İşi senior'ın başlattığı Claude alt ajanları ayrı worktree'lerde yapar; senior birleştirir ve doğrular. Canlı testler `.28`'de; Contabo VPS 10 (`.14`) ve VPS 20 (`.212`) çapraz işletim sistemi testleri için izinli; `.44` Plesk sunucusuna dokunulmaz. Ürün dokümanı yunsoft.com'da güncellenir.
- **Gerekçe:** 26-11-2026 incelemesi: 544 düz API dosyası, ~8k satır ölü/sahte kod, 36 kopya atomik yazma fonksiyonu, 8 katmanlı CSS ve 1.938 `!important`, 630 belge/görev dosyası.
- **Onaylayan:** İNSAN (26-11-2026 sohbet: "kod ve döküman karmaşasını temizleyecek bir plan yap subagentlara bu işleri dağıt")

## 2026-11-26 · yunsoft.com doküman yayını için `.44` istisnası
- **Karar:** yunsoft.com `.44` Plesk sunucusunda yayında. Yalnız senior Claude, yalnız T959 kapsamında, yunsoft.com sitesinin YunPanel ürün dokümanı dosyalarını yayımlamak için `.44`'e erişebilir. Plesk ayarı, başka site/domain, posta, DNS, servis veya paket değiştirilmez; müşteri verisi okunmaz. Yayından önce değişen dosyaların geri dönüş kopyası alınır, yayından sonra HTTP ve içerik doğrulanır. Junior ajanlar için `.44` yasağı istisnasız sürer.
- **Gerekçe:** Ürün dokümanının yunsoft.com'da güncellenmesi isteniyor ve site bu sunucuda.
- **Onaylayan:** İNSAN (26-11-2026 sohbet: ".44 için izin ver")

## 2026-11-26 · T958 `.28` kurulum onayı
- **Karar:** Temizlik dalının (`26-11-2026`) paketi, `orchestrator.py verify` geçtikten sonra ayrıca onay beklemeden `.28` test sunucusuna kurulur ve T958 canlı testleri koşturulur. Yalnız `.28`; Contabo VPS'ler ve `.44` bu onaya dahil değil. Kurulum `docs/DEVIR.md` paket yöntemiyle yapılır, önceki paket geri dönüş için yerinde kalır.
- **Onaylayan:** İNSAN (26-11-2026 sohbet: "testlerden sonra kur onayımı isteme")

## 2026-11-28 · T967 özel canlı kanallar için `.28` onayı
- **Karar:** T967 kapsamında `.28` test sunucusuna ikinci bir PHP-FPM sürümü kurulur, `13.07` sürüm geçişi koşulur ve iş bitince ikinci sürüm kaldırılır (geri alma ve sağlık kaydıyla). `13.02` paylaşılan phpMyAdmin onarımı ve `15.02` gerçek API yeniden başlatması diğer koşular dururken, üç `.28` yuvası kilitliyken yapılır. Yalnız `.28`; `.44` ve Contabo sunucuları dahil değil.
- **Onaylayan:** İNSAN (28-11-2026 sohbet: "onay veriyorum açık görevleri kapat")

## 2026-11-28 · T969 Docker dokümanı için yunsoft.com yayın onayı
- **Karar:** T969 Docker volume seçimi paragrafı (TR/EN `docker.md`) yunsoft.com'a yayımlanır. Kapsam T959 istisnasıyla aynı: yalnız senior, yalnız YunPanel `0.3.0` doküman dosyaları (`content/docs/yunpanel/0.3.0/`, `public/docs-assets/yunpanel/0.3.0/`, `registry.json` içindeki YunPanel kaydı). Önce yedek, sonra HTTP ve içerik doğrulaması. `.44`'te başka hiçbir şey değişmez.
- **Onaylayan:** İNSAN (28-11-2026 sohbet: "dokümanı yunsoft.com'a yükle")

## 2026-11-28 · Tasarım düzeltmeleri
- **Karar:** `.28` panel gezisinde bulunan tasarım sorunları T977–T981 görevleriyle düzeltilir ([görevler](../gorevler/tasarim-20261128.md)). İş arayüz katmanındadır; davranış, API ve onay akışları değişmez. İşi senior'ın başlattığı Claude alt ajanları ayrı worktree'lerde yapar; senior birleştirir, doğrular ve `.28`'de ekran görüntüleriyle karşılaştırır.
- **Onaylayan:** İNSAN (28-11-2026 sohbet: "Evet, başla")

## 2026-11-29 · Saldırı koruması (ödemeye açılmadan önce)
- **Karar:** Online ödemeye açılmadan önce saldırı koruması T985–T989 görevleriyle tamamlanır ([görevler](../gorevler/koruma-20261129.md)). CrowdSec ve ağ engelleyicisi Ubuntu deposundaki `crowdsec` ve `crowdsec-firewall-bouncer` paketleriyle panelin yönetilen hizmet kataloğundan kurulur; engelleyici kendi nftables tablolarını (`ip crowdsec`, `ip6 crowdsec6`) gelen trafik kancasıyla kullanır (Ubuntu paketi `forward` kancasını desteklemez; Docker'a yayınlanan portlar bu sürümde kapsam dışı), YunPanel ve Docker tablolarına dokunmaz. WordPress giriş denemeleri hem Nginx hız sınırıyla (http düzeyinde tek yönetilen dosya) hem paketle gelen YunPanel CrowdSec senaryosuyla durdurulur; hub'dan indirme yapılmaz. WAF gözlem modunda kalır; engelleme moduna geçiş bu kapsamda değil.
- **Gerekçe:** `.28`'de CrowdSec saldırıları tespit edip yasak kararı veriyor ama engelleyici kurulu olmadığı için hiçbir yasak uygulanmıyor (panelden elle eklenen yasak dahil). WordPress'e tek IP'den 1.447 giriş denemesi hiç fark edilmedi. Panel paketi korumayı kurmuyor, yalnız durumunu okuyor.
- **Onaylayan:** İNSAN (29-11-2026 sohbet: "Evet, başla")

## 2026-11-29 · CrowdSec engelleyicisi iptables + ipset modunda (T989 bulgusu)
- **Karar:** Ubuntu 24.04 `crowdsec-firewall-bouncer 0.0.25` nftables modunda IPv4 adreslerini set'e bayt sırası ters yazıyor (`.28`'de `2.57.121.112` kararı sette `112.121.57.2`); saldırganlar engellenmiyor, ilgisiz adresler engelleniyor. Engelleyici aynı Ubuntu paketiyle `mode: iptables` (Ubuntu `ipset` paketiyle) kullanılır: `.28` denemesinde set'te doğru adresler var, INPUT'ta `-m set --match-set crowdsec-blacklists src -j DROP`. Docker kuruluysa `iptables_chains` içine `DOCKER-USER` eklenir; böylece Docker'a yayınlanan portlar da korunur. Dış depo eklenmez. Önceki "nftables, gelen trafik kancası" kararının yerine geçer. Ayrıca `scripts/verify-nftables-crowdsec-live.mjs` ters adresi beklenen davranış sayıyordu; düzeltilir.
- **Gerekçe:** Doğru adresleri engellemeyen bir engelleyici korumadan daha kötü. iptables modu Ubuntu deposundaki aynı paketle çalışıyor ve Docker kapsamını da açıyor.
- **Onaylayan:** SENIOR (29-11-2026; İNSAN'ın "Evet, başla" kapsamı içinde teknik seçim, dış depo yok)

## 2026-11-29 · Yarım kalmış CrowdSec kurulum işi canlı koruma kanıtıyla kapanır (T989 bulgusu)
- **Karar:** `recover-service-mutation`, yalnız CrowdSec kurulum işinde makbuzdaki durum özeti yerine canlı kanıta bakar: paketler kurulu, birimler çalışıyor, engelleyici kararları çekiyor ve güvenlik duvarı kuralları yerinde. Makbuz ve kimlik denetimi kalır; diğer hizmetlerde özet denetimi değişmez. Elle iş kaydı düzeltme yolu açılmaz.
- **Gerekçe:** Koruma yöneticisi kurulumdan sonra ana makineyi meşru olarak değiştiriyor ve paket politikası sürümler arasında değişti (`ipset`); özet bu yüzden asla eşleşmiyor ve yarım iş API'nin açılmasını kalıcı olarak engelliyor (`.28`, 29 Kasım).
- **Onaylayan:** SENIOR (29-11-2026; İNSAN'ın "Evet, başla" kapsamı içinde teknik seçim)
