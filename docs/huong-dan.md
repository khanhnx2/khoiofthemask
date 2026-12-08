# Khôi & Nguyên: Lướt Hang Đèn Lồng

Game arcade dọc cho điện thoại, làm bằng **Cocos Creator 3.8**. Bạn điều khiển Khôi, một chú đèn lồng nhỏ, lướt trong hang động. Khôi chỉ dừng lại khi chạm tường.

## Nhân vật

Ở menu, chạm vào thẻ để chọn **Khôi** (bạn nam, đèn lồng vuông, lông mày rậm), **Nguyên** (bạn nữ, đèn lồng tròn, có nơ hồng, lông mi và má hồng) hoặc **Bố** (đèn lồng vuông to bản, đeo kính tròn, lông mày rậm và có ria mép). Ba nhân vật chơi giống nhau, chỉ khác hình dáng. Lựa chọn được lưu lại, và màu đèn mua trong cửa hàng dùng chung cho cả ba.

## Cách chơi

- **Vuốt** (hoặc phím mũi tên / WASD): Khôi lướt thẳng theo hướng đó cho tới khi đụng tường.
- Vuốt trong lúc đang lướt: lệnh được ghi nhớ và chạy ngay khi Khôi dừng.
- Nhặt **đom đóm** (điểm), **xu** (tiền mua đèn mới), **sao** (3 sao mỗi màn).
- Tránh **gai**, **dơi**, **tên** từ ống phóng và **Bóng Tối** dâng từ dưới lên.
- **Bom**: nằm giữa một khoảng trống 3x3. Lúc bom nhỏ (1x1) thì vô hại, lướt qua thoải mái. Cứ khoảng 3 giây bom lại châm ngòi: ngòi lóe sáng, bom phồng đỏ và khung 3x3 nháy đỏ trong 0,9 giây, rồi bom nổ kín cả ô 3x3 trong nửa giây. Chạm vào lúc nổ là thua (Khiên đỡ được một lần). Nổ xong bom thu lại 1x1. Có từ màn 30 và trong chế độ Vô Tận từ độ cao khoảng 50.
- **Rắn khổng lồ**: màn hình nháy đỏ, có còi báo, và hàng ngang hoặc cột dọc bạn đang đứng được tô đỏ kèm mũi tên chỉ hướng rắn chạy. Khoảng 1,6 giây sau, rắn lao qua hết hàng hoặc cột đó (trái sang phải, phải sang trái, trên xuống hoặc dưới lên), xuyên qua cả tường. Hãy rời khỏi hàng hoặc cột đó trước khi rắn tới. Rắn có thể xuất hiện ở mọi màn (màn sau xuất hiện dày hơn) và trong chế độ Vô Tận từ độ cao 12.
- **Rắn đen**: xuất hiện ngẫu nhiên phía sau bạn rồi bò theo đúng đường bạn đã đi, trong 20 giây thì biến mất (thanh trạng thái đếm ngược "RẮN ĐEN …s"; khi nó biến mất sẽ hiện dòng chữ "Khôi/Nguyên chạy với tốc độ ánh sáng!"). Nó chậm hơn người đang lướt nhưng nhanh hơn người đứng yên, nên hãy tiếp tục di chuyển. Khiên đỡ được một lần và đẩy nó lùi lại, Băng giá làm nó đứng im. Có ở mọi màn và trong chế độ Vô Tận từ độ cao 20.
- **Tốc độ rắn**: cả hai loại rắn chạy nhanh dần theo màn (rắn khổng lồ từ 15 lên 24 ô/giây, rắn đen từ 3,5 ô/giây ở màn 1 lên 22 ô/giây ở màn 1000, gần bằng tốc độ lướt 24 ô/giây của người chơi). Trong chế độ Vô Tận, mỗi loại nhanh dần theo số lần nó đã xuất hiện và đạt tốc độ tối đa từ lần thứ 13.
- Vật phẩm hỗ trợ:
  - **Khiên**: đỡ một đòn, sau đó bất tử 1,5 giây.
  - **Nam châm**: hút đom đóm và xu xung quanh trong 10 giây.
  - **Băng giá**: đóng băng dơi, tên và Bóng Tối trong 5 giây.

## Chế độ chơi

| Chế độ | Mô tả |
|---|---|
| Chơi theo màn | 1000 màn, chia trang 20 màn. Qua màn để mở màn tiếp theo, mỗi màn có 3 sao. Màn 1–8 làm tay; màn 9–1000 được sinh tự động, càng về sau hang càng cao, càng nhiều dơi, tên, Bóng Tối, rắn và bom (từ màn 30), rắn cũng chạy nhanh hơn. |
| Vô tận | Hang sinh ngẫu nhiên, càng lên cao càng nhiều dơi và tên. Bóng Tối tăng tốc dần. |
| Đèn Lồng | Cửa hàng 5 màu đèn, mua bằng xu. |
| Gia Đình | Phòng riêng cho Bố, Khôi và Nguyên: gọi video và đua Vô Tận cùng nhau. Chỉ có trên bản web. |

Tiến trình (xu, sao, kỷ lục, đèn đã mua) được lưu trong `localStorage`.

## Phòng gia đình (gọi video và đua 3 người)

- **Đăng nhập:** bấm **GIA ĐÌNH** rồi nhập mã PIN 6 số của mình. Mỗi người một mã, và mã quyết định bạn là ai (nhân vật tự chuyển theo). Máy nhớ mã cho lần sau; bấm **ĐĂNG XUẤT** để quên mã.
- **Một người, một máy:** nếu cùng một mã đăng nhập ở máy thứ hai, máy trước bị đăng xuất ngay (thoát cuộc gọi, thoát cuộc đua) và hiện thông báo "ĐÃ ĐĂNG XUẤT".
- **Gọi video:** trong phòng bấm **BẬT CAMERA** (lần đầu trình duyệt hỏi quyền dùng camera và micro). Máy nhớ lựa chọn: lần sau đăng nhập cuộc gọi tự mở lại cho tới khi bấm **TẮT CAMERA**. Hình nhỏ (320x240, 15 hình/giây) để đỡ tốn mạng. Hình mỗi người hiện ngay trên thẻ của họ ở phòng Gia Đình và phòng chờ (hình của bạn được lật như soi gương); trong lúc đua, hình của những người khác xếp dọc bên phải, dưới bảng xếp hạng. Ở các màn hình khác vẫn nghe được tiếng. Thẻ ghi ĐANG GỌI cho người đang mở camera, kèm ĐANG NỐI... hoặc LỖI MẠNG khi đường truyền có vấn đề. Khi đang gọi thì nhạc nền tắt hẳn. Hai người ngồi cạnh nhau sẽ nghe tiếng vang (máy này phát tiếng người kia ra loa, micro máy kia lại thu vào): mỗi người chạm vào thẻ của người ngồi cạnh để tắt tiếng của họ trên máy mình. Hình vẫn hiện, thẻ ghi ĐÃ TẮT TIẾNG, người ở xa vẫn nghe cả hai bình thường. Chạm lần nữa để bật lại. Máy nhớ lựa chọn này cho các lần sau. Nếu không nghe hay không thấy người khác, chạm vào màn hình một lần. Để đỡ tốn tiền, máy nào mở camera mà 30 phút liền không có thao tác gì (không chạm, không bấm phím, không đổi màn hình) sẽ tự tắt cuộc gọi và báo "Camera tự tắt sau 30 phút không thao tác."; cuộc gọi không tự mở lại cho tới khi bấm **BẬT CAMERA**. Hình và tiếng đi qua Cloudflare Realtime SFU: mỗi máy gửi lên một luồng, máy chủ chia cho những người còn lại. Gói miễn phí của Cloudflare có 1.000 GB mỗi tháng, quá mức đó mới tính tiền. Muốn tắt hẳn gọi video: đổi `CALLS_ENABLED` thành `false` trong [family-room.ts](../assets/scripts/logic/family-room.ts) rồi triển khai lại cả máy chủ lẫn game. Khi chưa lưu hai biến bí mật SFU bên dưới, nút vẫn hiện nhưng báo "Máy chủ chưa bật gọi video."
- **Chat:** trong phòng Gia Đình và phòng chờ, hộp trò chuyện luôn nằm ở 1/3 dưới màn hình và không đóng được. Gõ tin rồi bấm **GỬI** (hoặc Enter). Máy chủ giữ 50 tin gần nhất nên ai vào sau vẫn đọc được. Hộp chat ẩn khi vào đua hay rời phòng, và hiện lại đủ tin nhắn khi quay về.
- **Đua Vô Tận:** bấm **SẴN SÀNG ĐUA** để vào **PHÒNG CHỜ** ngay; phòng chờ cho biết đang có bao nhiêu người sẵn sàng. Bấm **HỦY** để thôi chờ. Nếu người khác đang đua, thẻ của họ ghi ĐANG ĐUA và phòng báo "Cuộc đua đang diễn ra. Chờ lượt sau nhé!"; người mới vào chờ cuộc sau. Khi có ít nhất 2 người sẵn sàng, những người đó được đưa vào cùng một hang Vô Tận (cùng hạt giống ngẫu nhiên) và đếm ngược 10 giây. Ai bấm sẵn sàng khi còn ít nhất 2 giây đếm ngược vẫn được vào cùng cuộc đua; muộn hơn thì chờ cuộc sau. Hết đếm ngược, Bóng Tối bắt đầu dâng ngay, kể cả khi chưa vuốt. Nhân vật của người khác hiện rõ trong hang cùng bạn, không có nút tạm dừng. Góc trên bên phải có bảng xếp hạng trực tiếp: ai đang dẫn đầu (tên màu vàng) và mỗi người đã leo được bao nhiêu mét; người đã thua có dấu ✕. Góc trên bên trái có các ô vuông nhỏ, mỗi ô là một đối thủ: ô cho thấy đoạn hang quanh người đó lúc này, kèm tên và số mét; người đã thua có ô tối đi và dấu ✕. Mép dưới màn hình có thanh **emoji nhanh** (👌 OK, 👋 Hello, 🎉 Yahoo!, 😠 Grừ!, 😱 Sợ quá!, 😂 Haha, 💪 Cố lên!, 😮 Wow!): chạm một cái là gửi cho những người cùng đua. Bong bóng của người khác hiện trên ô vuông của họ, của bạn thì hiện ngay trên thanh. Mỗi giây gửi được một cái; người đã thua vẫn gửi được tới khi cuộc đua kết thúc. Ai leo cao nhất thắng (bằng mét thì xét điểm), người rời cuộc đua xếp cuối. **ĐUA LẠI** đưa bạn về phòng ở trạng thái sẵn sàng.
- **Thông báo:** trong phòng, bấm **BẬT THÔNG BÁO** (trình duyệt hỏi quyền một lần). Khi bạn đã thoát game hoặc để game chạy nền, máy sẽ báo khi có tin nhắn mới, khi có người vào phòng chờ (mỗi người tối đa một lần mỗi phút), và khi một cuộc đua bắt đầu. Bấm vào thông báo là mở thẳng phòng Gia Đình. Mỗi người có thể bật trên nhiều máy (tối đa 4). Đăng xuất thì máy đó thôi nhận thông báo. Trên iPhone/iPad, thông báo chỉ chạy khi game đã được **thêm vào Màn hình chính** và mở từ đó (iOS 16.4 trở lên). Bản xem thử trên máy (localhost) chỉ có thông báo khi mở với `?sw`.
- **Máy chủ:** một Cloudflare Worker với Durable Object trong thư mục [server/](../server) (gói miễn phí). Nó chuyển chat và thông tin cuộc đua, và giữ khóa của Realtime SFU: game gọi SFU qua đường `/sfu/` của Worker (kèm mã PIN), nên khóa không bao giờ nằm trong game. Luật của phòng nằm trong [family-room.ts](../assets/scripts/logic/family-room.ts) và có test.
- **Mã PIN không nằm trong code** (repo công khai). Chúng chỉ được lưu dưới dạng biến bí mật `PINS` trên Cloudflare, dạng JSON `{"<mã>": "bo" | "khoi" | "nguyen", ...}`.

Triển khai và thay mã (chạy trong thư mục `server`):

```bash
npm install
npx wrangler login              # đăng nhập Cloudflare trên trình duyệt
npx wrangler deploy             # in ra địa chỉ dạng https://khoi-nguyen-room.<tên>.workers.dev
npx wrangler secret put PINS    # dán JSON các mã PIN
# Gọi video: tạo app trong Cloudflare (Realtime → Serverless SFU), rồi lưu App ID và App Secret
npx wrangler secret put REALTIME_SFU_APP_ID
npx wrangler secret put REALTIME_SFU_BEARER_TOKEN
# Tùy chọn, để cuộc gọi chạy cả trên mạng 4G khó tính: tạo TURN key trong Cloudflare (Realtime → TURN)
npx wrangler secret put TURN_KEY_ID
npx wrangler secret put TURN_KEY_API_TOKEN
# Thông báo: tạo khóa ký VAPID và lưu thẳng thành biến bí mật VAPID_JWK (khóa không hiện ra màn hình).
# Đổi khóa thì các máy tự đăng ký lại ở lần đăng nhập sau.
node scripts/make-vapid-key.mjs
node scripts/make-vapid-key.mjs --dev   # khóa riêng cho wrangler dev, ghi vào .dev.vars
```

Sau khi triển khai, ghi địa chỉ `wss://…workers.dev/room` vào `PROD_URL` trong [family-link.ts](../assets/scripts/net/family-link.ts). Khi `PROD_URL` còn trống, nút GIA ĐÌNH bị ẩn trên bản web.

Thử trên máy: tạo `server/.dev.vars` (đã bị git bỏ qua) với `PINS={"111111":"bo","222222":"khoi","333333":"nguyen"}` (thêm `REALTIME_SFU_APP_ID=...` và `REALTIME_SFU_BEARER_TOKEN=...` nếu muốn thử gọi video), chạy `npx wrangler dev --port 8787` trong `server`, rồi `npm run preview`; bản chạy ở localhost tự nối tới `ws://localhost:8787/room`.

## Chạy game

1. Cài **Cocos Dashboard**, sau đó cài **Cocos Creator 3.8.x** (đã thử với typings của 3.8.6).
2. Trong Dashboard chọn **Add / Import project**, chọn thư mục `khoiofthemask`.
3. Khi editor mở, nhấp đúp `assets/scenes/main.scene`.
4. Bấm nút **Play** (▶) để chạy thử trên trình duyệt.
5. Để xuất bản: **Project → Build**, chọn nền tảng (Web Mobile, Android, iOS...). Ở mục *Start Scene*, chọn `main`.

Nếu scene báo thiếu script hoặc bạn mở một scene trống, game vẫn tự khởi động: `GameRoot` tự gắn vào `Canvas` khi scene chạy. Bạn cũng có thể tự kéo component `GameRoot` vào node `Canvas`.

Game không cần ảnh hay âm thanh, mọi thứ được vẽ bằng `Graphics` và `Label`. Thiết kế dọc 720×1280. Điện thoại dài hơn sẽ thấy thêm hang, còn cửa sổ ngang có thêm lề hai bên.

## Chạy thử nhanh trên trình duyệt (không cần Cocos)

```bash
npm run preview
```

Sau đó mở http://localhost:8723. Lệnh này đóng gói chính code game cùng `tools/web-preview/cc`. Đó là một lớp giả lập nhỏ, cài lại bằng Canvas 2D đúng những API Cocos mà game dùng. Bản này chỉ để chơi thử và kiểm tra nhanh. Bản phát hành thật vẫn phải build bằng Cocos Creator.

## Bản web trên GitHub Pages (PWA)

Chơi tại: https://khanhnx2.github.io/khoiofthemask/

- Mỗi lần push lên nhánh `main`, workflow [deploy-pages.yml](../.github/workflows/deploy-pages.yml) sẽ chạy test, build bản trình duyệt (`npm run preview:build`) rồi đưa thư mục `tools/web-preview/www` lên Pages.
- Đây là **PWA**: trên điện thoại chọn "Thêm vào màn hình chính" (hoặc nút cài đặt trên Chrome máy tính), game sẽ mở toàn màn hình như một app và **chơi được khi không có mạng**.
- **Cập nhật:** mỗi lần build có một số phiên bản mới (`version` trong package.json + mã commit + thời gian), được ghi vào `sw.js` do [prepare-www.js](../tools/web-preview/prepare-www.js) tạo từ [sw-template.js](../tools/web-preview/sw-template.js). Khi có bản mới, nó tải ngầm, rồi game hiện thanh **"Có phiên bản mới! — CẬP NHẬT"**. Bấm vào thì game tải lại với bản mới. Game tự kiểm tra bản mới mỗi khi bạn quay lại game và cứ 5 phút một lần.
- Trên iPhone, game luôn nằm gọn trong vùng an toàn (không bị tai thỏ, thanh trạng thái hay thanh Home che). Khi xoay máy hoặc kích thước màn hình thay đổi, game tự thu nhỏ cho vừa.
- Trên server thử nghiệm ở máy (`npm run preview`), service worker bị tắt để không giữ bản cũ. Thêm `?sw` vào cuối địa chỉ nếu muốn thử nó.
- Icon app được vẽ bằng [make-icons.py](../tools/web-preview/make-icons.py).

## Âm thanh

Nhạc và hiệu ứng là nhạc gốc, được tổng hợp bằng code trong [tools/audio/generate-audio.py](../tools/audio/generate-audio.py). Script xuất ra file MP3 trong `assets/resources/audio/`:

- `music-menu`: nhạc nhẹ 90 BPM cho menu, 43 giây, lặp lại.
- `music-game`: nhạc dồn dập 128 BPM khi chơi, 30 giây, lặp lại. Giai điệu dùng âm giai ngũ cung La thứ.
- `sfx-*`: lướt, đom đóm, xu, sao, power-up, vỡ khiên, chết, qua màn, bấm nút, còi báo rắn, tiếng rắn lao qua, tiếng gầm của rắn đen và tiếng bom nổ.

Nút **♪ BẬT/TẮT** nằm ở góc menu và trong màn tạm dừng. Lựa chọn này được lưu lại. Muốn sửa giai điệu, bạn chỉnh các dòng nốt trong script rồi chạy lại (cần `numpy` và `ffmpeg`):

```bash
python tools/audio/generate-audio.py
```

Muốn tạo lại riêng vài file, ghi tên của chúng sau lệnh, ví dụ `python tools/audio/generate-audio.py sfx-snake-warn sfx-snake-run`.

Trên web, trình duyệt chỉ cho phát âm thanh sau lần chạm hoặc bấm phím đầu tiên.

## Cấu trúc code

```
assets/scripts/
  game-root.ts          Component chính: menu, chọn màn, cửa hàng, HUD, tạm dừng, kết quả
  logic/                Logic thuần, không import 'cc', nên test được bằng Node
    types.ts            Hướng, ô bản đồ, vật phẩm
    grid.ts             Lưới bản đồ và luật lướt (computeSlide)
    world.ts            Vật phẩm, dơi, ống tên, mũi tên
    snake.ts            Rắn khổng lồ (lao qua một hàng/cột) và rắn đen (bò theo đường đã đi)
    game-session.ts     Mô phỏng một lượt chơi (di chuyển, va chạm, power-up, Bóng Tối)
    level-parser.ts     Đọc màn chơi dạng chữ ASCII
    levels.ts           8 màn làm tay, cộng màn 9–1000 dựng khi cần
    level-builder.ts    Dựng màn 9–1000 từ số thứ tự màn (cùng số luôn ra cùng màn)
    endless-generator.ts Sinh hang vô tận, luôn có đường đi lên
    solver.ts           BFS kiểm tra màn chơi qua được
    save-data.ts        Lưu tiến trình, danh sách đèn lồng
  view/                 Phần hiển thị bằng Cocos
    world-view.ts       Vẽ hang, vật phẩm, nhân vật, hiệu ứng, camera
    swipe-input.ts      Vuốt và bàn phím
    sound.ts            Nhạc nền và hiệu ứng âm thanh (AudioSource)
    ui-kit.ts           Tạo nút, chữ, lớp phủ bằng code
    hero-art.ts         Vẽ nhân vật Khôi, Nguyên và Bố
    palette.ts          Bảng màu
tests/                  Test Node cho phần logic
```

## Tự thiết kế màn mới

Thêm một mục vào danh sách màn làm tay trong `assets/scripts/logic/levels.ts`. Mỗi màn rộng 11 ô và có đúng 3 sao.

Màn 9–1000 không lưu sẵn mà được dựng ngay khi mở màn (mỗi màn vài mili giây), từ số thứ tự màn với hạt giống cố định, nên cùng một số luôn ra cùng một màn. Muốn đổi độ khó, sửa hàm `planLevel()` trong [level-builder.ts](../assets/scripts/logic/level-builder.ts): độ khó tăng nhanh tới màn 100, sau đó tăng chậm tới màn 1000.

Lưu ý: đổi `planLevel()` hay bộ sinh hang sẽ làm các màn thay đổi, nhưng số sao người chơi đã đạt vẫn được giữ theo số thứ tự màn.

| Ký tự | Nghĩa | Ký tự | Nghĩa |
|---|---|---|---|
| `#` | tường | `P` | điểm xuất phát |
| ` ` | ô trống | `E` | lối ra |
| `.` | đom đóm | `c` | xu |
| `*` | sao | `^` | gai |
| `S` | khiên | `M` | nam châm |
| `F` | băng giá | `h` / `v` | dơi bay ngang / dọc |
| `U` `D` `L` `R` | ống tên bắn lên / xuống / trái / phải | `B` | bom (đặt giữa một khoảng trống 3x3) |

Đặt `darkness: 0.6` (số hàng/giây) để bật Bóng Tối cho màn đó, và `snakes: 8` (trung bình số giây giữa hai lần rắn xuất hiện) để bật rắn. Sau đó chạy test. Test sẽ báo lỗi nếu lối ra hoặc sao nào không tới được mà không chạm gai.

## Chạy test

```bash
npm install
```

```bash
npm test
```

Bộ test kiểm tra luật lướt, va chạm, power-up, lưu dữ liệu, cả 1000 màn (thắng được và lấy đủ 3 sao), và 40 hang vô tận cao 800 hàng (luôn có đường an toàn lên trên).
