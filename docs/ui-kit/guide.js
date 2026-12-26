// The thresholds refer to the listed pairs, not to an audit of the application.
function luminance(hex){
  const channels=hex.match(/[a-f\d]{2}/gi).map(pair=>{
    const c=parseInt(pair,16)/255;
    return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;
  });
  return channels[0]*0.2126+channels[1]*0.7152+channels[2]*0.0722;
}
function contrastCard(element){
  const style=getComputedStyle(element);
  const color=name=>style.getPropertyValue('--'+name).trim().toUpperCase();
  const pairs=[
    ['Chữ chính','ink','surface'],
    ['Nền hội thoại','ink','paper'],
    ['Giờ gửi, mô tả','mute','paper'],
    ['Chữ phụ khi chọn','mute','tint'],
    ['Nút chính, tin gửi','on-primary','primary'],
    ['Rê chuột','on-primary','hover'],
    ['Đang nhấn','on-primary','pressed'],
    ['Mục đã chọn','choice','tint'],
    ['Liên kết','violet','surface'],
    ['Đang hoạt động','green','surface'],
    ['Đang chờ','warning','surface'],
    ['Lỗi gửi','red','paper'],
    ['Xác nhận xóa','#FFFFFF','destructive'],
    ['Viền ô nhập','control','soft',3],
    ['Viền tiêu điểm','focus','surface',3]
  ];
  for(const [label,fg,bg,min=4.5] of pairs){
    const a=fg.startsWith('#')?fg:color(fg), b=color(bg);
    const l=luminance(a),r=luminance(b);
    const ratio=(Math.max(l,r)+0.05)/(Math.min(l,r)+0.05);
    const ok=ratio>=min;
    element.insertAdjacentHTML('beforeend','<div class="pair"><span style="color:'+a+';background:'+b+'">'+(min===3?'□':'Aa')+'</span><div>'+label+'<code>'+a+' / '+b+'</code></div><strong class="'+(ok?'':'fail')+'">'+(ok?'✓ ':'! ')+ratio.toFixed(2)+':1</strong></div>');
  }
}
function layoutDemo(){
  const width=Number(document.querySelector('#screen-width').value);
  document.querySelector('#size').textContent=width+' px';
  const single=width<768, overlay=width<1280;
  const list=width<1024?280:320;
  const center=single?width:width-72-list-(overlay?0:320);
  const columns=single?[]:[['Nav',72],['Hộp thư',list]];
  columns.push(['Chat',center,'major']);
  if(!overlay)columns.push(['Chi tiết',320]);
  document.querySelector('#layout').innerHTML=columns.map(([text,size,c])=>'<span class="'+(c||'')+'" style="flex:'+size+'">'+text+'<br>'+size+'</span>').join('');
  document.querySelector('#layout-detail').textContent=single
    ?'Một màn hình mỗi lần. Mở chat sẽ ẩn thanh dưới. Chạm tên để xem thông tin trên một trang con.'
    :overlay?'Bảng chi tiết rộng 320 px phủ lên bên phải. Đóng bảng để quay lại đúng vị trí đọc.'
    :'Bảng chi tiết chiếm 320 px khi mở. Khi đóng, phần chat nhận lại toàn bộ khoảng trống.';
}
function setupGuide(root){
  const wcag='https://www.w3.org/WAI/WCAG22/Understanding/';
  const carbon='https://www.carbondesignsystem.com/building-blocks/foundations/';
  const ref=(url,text)=>'<a href="'+url+'" target="_blank" rel="noopener noreferrer">'+text+'</a>';
  const w=(slug,label)=>ref(wcag+slug+'.html',label);
  const source=(...urls)=>'<p class="source">Tham khảo　'+urls.join(' · ')+'</p>';
  const demos=[
    ['Trang chủ',56,64,700,'Chuyện nhỏ, niềm vui lớn.'],
    ['Đăng nhập, đăng ký',32,40,700,'Chào bạn trở lại!'],
    ['Tên màn hình',24,32,700,'Tin nhắn'],
    ['Tên bảng bên',19,28,700,'Thông tin trò chuyện'],
    ['Tên người gửi',16,24,600,'Nguyễn Hải Yến'],
    ['Tin nhắn, ô soạn',16,24,400,'Hẹn ở cổng chính lúc 6 giờ sáng thứ bảy nhé!'],
    ['Nút và nhãn',14,20,600,'Chấp nhận tin nhắn'],
    ['Thời gian, mô tả',13,18,400,'10:22 · Đã xem']
  ];
  root.innerHTML=[
    '<div class="tag">Mini Hermes · Phiên bản 02</div><h1>Quy chuẩn thiết kế</h1>',
    '<p>Giữ cuộc trò chuyện ở trung tâm. Mọi màn hình cần cho người dùng biết mình đang nói với ai, điều gì vừa xảy ra và thao tác nào nên làm tiếp.</p>',
    '<section class="chapter"><h2>01　Bố cục và khoảng cách</h2>',
    '<p>Trang giới thiệu dùng khung tối đa 1.200 px, 12 cột cách nhau 24 px. Lời mời chiếm 5 cột, minh họa chiếm 7 cột. Dưới 768 px xếp dọc, lề 16–20 px. Trang xác thực chia đôi, giữ biểu mẫu trong khoảng 360–400 px khi đủ chỗ.</p>',
    '<h3>Thử thay đổi chiều rộng vùng chat</h3>',
    '<div class="measure"><label for="screen-width">Khung trình duyệt</label><input type="range" min="320" max="1920" value="1440" step="1" id="screen-width"><output id="size" for="screen-width"></output></div><div id="layout"></div><p id="layout-detail" class="hint"></p>',
    '<p>Dưới 768 px dùng một vùng chính. Từ 768 px có thanh điều hướng 72 px và danh sách 280 px. Từ 1.024 px tăng danh sách lên 320 px. Từ 1.280 px mới đặt bảng phải cạnh chat. Đây là các mốc riêng của Mini Hermes.</p>',
    '<div class="scale">'+[4,8,12,16,24,32,48,64].map(n=>'<div><i style="width:'+n+'px"></i>'+n+' px</div>').join('')+'</div>',
    '<p>4 px giữa tên và dòng xem trước, 8 px giữa biểu tượng và nhãn, 12 px giữa avatar và chữ, 16 px cho lề nội dung. Dùng 24 px giữa các nhóm thao tác, 32 px giữa các phần biểu mẫu, 48–64 px để tách các khối trang chủ.</p>',
    '<p>Trong hộp thư, căn tên và dòng xem trước theo cùng mép trái, giờ và số chưa đọc theo mép phải. Giữ tên và hành động trước, rút ngắn phần xem trước khi thiếu chỗ. Trên điện thoại, gom công cụ phụ vào dấu cộng.</p>',
    source(ref(carbon+'spacing/overview','Carbon · khoảng cách'),w('reflow','WCAG 1.4.10 · dàn lại nội dung')),'</section>',
    '<section class="chapter"><h2>02　Màu theo mục đích</h2>',
    '<p>Tím dành cho tin mình gửi và hành động chính. Tin đến dùng nền trung tính. Mục đang chọn có thêm vạch, tin chưa đọc có số, cảnh báo có chữ. Dùng đỏ cho lỗi và thao tác khó hoàn tác. Màu avatar chỉ để phân biệt người.</p>',
    '<p class="hint">Mỗi hàng ghi màu phía trước / màu nền. Tỷ lệ tính trực tiếp từ mã màu. Dấu ✓ cho biết cặp màu đạt ngưỡng tương ứng. Kiểm tra chữ ở mức 4,5:1, hai hàng viền ở mức 3:1. So sánh trước khi làm tròn.</p>',
    '<div class="duo"><div class="colors" data-palette="light"><h3>Chế độ sáng</h3></div><div class="colors" data-palette="dark"><h3>Chế độ tối</h3></div></div>',
    '<p class="hint">Tỷ lệ áp dụng cho nền đặc của từng cặp. Với ảnh và video, đặt nhãn trên một lớp nền đặc và kiểm tra lại khi triển khai. Nút Chế độ tối đổi cả tài liệu và mẫu đang xem.</p>',
    source(ref(carbon+'color/overview','Carbon · màu theo vai trò'),w('contrast-minimum','WCAG 1.4.3 · chữ'),w('non-text-contrast','1.4.11 · thành phần giao diện'),w('use-of-color','1.4.1 · dùng màu')),'</section>',
    '<section class="chapter"><h2>03　Kiểu chữ tiếng Việt</h2><p>Be Vietnam Pro là phông chính. Dự phòng bằng Segoe UI và sans-serif. Dùng 400 cho nội dung, 500 cho bộ lọc, 600 cho tên và nút, 700 cho tiêu đề. Cột trái ghi cỡ chữ / chiều cao dòng, sau đó là độ đậm.</p>',
    demos.map(([name,size,leading,weight,example])=>'<div class="type-line"><small><strong>'+name+'</strong>'+size+' / '+leading+' px　·　'+weight+'</small><span style="--sz:'+size+'px;font-size:var(--sz);line-height:'+leading+'px;font-weight:'+weight+'">'+example+'</span></div>').join(''),
    '<p>Trên điện thoại, tiêu đề lớn giảm còn 38/46 px, tiêu đề hộp thoại 21/28 px. Giữ tin nhắn ở 16/24 px. Cho phép ngắt đường dẫn dài, giữ dấu tiếng Việt và không cắt thân tin. Tên dài có thể rút gọn khi người dùng xem được đầy đủ ở bảng thông tin.</p>',
    '<p class="hint">Khi triển khai, đổi px sang rem theo cỡ chữ gốc. Kiểm tra “Nguyễn Thị Ánh Tuyết”, “Đắk Lắk” và “Ước gì thứ bảy trời nắng!” ở mức phóng chữ 200%. Mẫu chữ lớn trong bảng được thu gọn trên điện thoại và bản in.</p>',
    source(ref('https://fontsource.org/fonts/be-vietnam-pro','Be Vietnam Pro'),ref('../web/fonts/OFL.txt','Giấy phép OFL 1.1'),ref(carbon+'typography/overview','Carbon · phân cấp chữ'),w('text-spacing','WCAG 1.4.12 · giãn chữ'),w('resize-text','1.4.4 · đổi cỡ chữ')),'</section>',
    '<section class="chapter"><h2>04　Thành phần và phản hồi</h2>',
    '<div class="states"><span class="demo-btn">Gửi</span><span class="demo-btn hover">Rê chuột</span><span class="demo-btn pressed">Đang nhấn</span><span class="demo-btn focus">Tiêu điểm</span><span class="demo-btn off">Đang gửi…</span><span class="demo-btn remove">Thu hồi</span></div>',
    '<ul><li><b>Nút.</b> Mỗi vùng có một hành động nổi bật. Nút chính cao ít nhất 44 px, bo 12 px. Biểu tượng 20–24 px nằm giữa vùng bấm 44 × 44 px. Dùng tên truy cập cho nút chỉ có biểu tượng. Khi gửi, khóa đúng nút để tránh gửi lặp.</li>',
    '<li><b>Biểu mẫu.</b> Nhãn ở trên, cách ô 8 px. Ô cao từ 48 px khi xác thực. Viền tiêu điểm 3 px cách nút 3 px. Lỗi nằm cạnh ô liên quan và nêu cách sửa, ví dụ “Mật khẩu cần ít nhất 8 ký tự”.</li>',
    '<li><b>Tin nhắn.</b> Tin nhận trái, tin gửi phải. Chiều rộng tối đa 68% trên máy tính và 84% trên điện thoại. Thân tin ngắt dòng, chừa 16 px hai bên. Trạng thái gửi lỗi và Thử lại đi cùng tin gốc.</li>',
    '<li><b>Lớp phủ.</b> Hộp thoại 480 px trên máy tính, thu theo chiều rộng còn trống. Điện thoại dùng bảng trượt hoặc trang riêng nếu cần nhập dài. Giữ tiêu đề và nút chính trong tầm nhìn, cuộn phần thân.</li>',
    '<li><b>Chuyển động.</b> Đổi trạng thái nút trong 120 ms, mở bảng trong 180 ms. Khi người dùng chọn giảm chuyển động, bỏ hiệu ứng trượt. Không tự cuộn khi họ đang đọc tin cũ.</li></ul>',
    '<p class="hint">WCAG 2.2 AA đặt ngưỡng 24 × 24 CSS px cho mục tiêu con trỏ, có ngoại lệ. Mini Hermes chọn 44 × 44 px cho thao tác chính. Kích thước ghi ở đây là kích thước thiết kế trước khi thu nhỏ minh họa.</p>',
    source(w('target-size-minimum','WCAG 2.5.8 · vùng bấm'),w('error-identification','3.3.1 · nhận diện lỗi')),'</section>',
    '<section class="chapter"><h2>05　Kiểm tra khi triển khai</h2>',
    '<ul><li><b>Bàn phím.</b> Tab theo thứ tự đọc. Shift + Tab đi ngược. Giữ tiêu điểm trong hộp thoại, Escape đóng và trả về nút mở. Hành động xóa đặt tiêu điểm đầu ở Hủy. Không để thanh ghim che tiêu điểm.</li>',
    '<li><b>Đọc màn hình.</b> Cho tiêu đề hộp thoại một tên. Dùng role="status" để thông báo gửi xong hoặc đang kết nối mà không lấy tiêu điểm. Dùng role="alert" cho lỗi cần xử lý ngay. Không đọc lại cả lịch sử khi có tin mới.</li>',
    '<li><b>Không gian hẹp.</b> Kiểm tra ở 320 CSS px, cỡ chữ 200%, bàn phím ảo và tên dài. Thử giãn dòng 1,5 lần, khoảng sau đoạn 2 lần, giãn chữ 0,12 em và giãn từ 0,16 em. Kiểm tra nút vẫn hiện, nội dung chính không cần cuộn ngang.</li>',
    '<li><b>Mạng và quyền.</b> Thử mất mạng lúc gửi, mic bị từ chối và mất quyền quản trị trong khi mở menu. Giữ bản nháp, thông báo kết quả và cung cấp thao tác khả dụng tiếp theo.</li></ul>',
    '<p>Đây là tiêu chí nghiệm thu cho ứng dụng sau này. Các khung xem trước là minh họa tĩnh. Việc kiểm tra cặp màu riêng lẻ chưa xác nhận toàn bộ sản phẩm đạt WCAG.</p>',
    source(ref('https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/','WAI-ARIA · hộp thoại'),w('focus-not-obscured-minimum','WCAG 2.4.11 · tiêu điểm'),w('status-messages','4.1.3 · thông báo')),'</section>'
  ].join('');
  root.querySelectorAll('.colors').forEach(contrastCard);
  root.querySelector('#screen-width').oninput=layoutDemo;
  layoutDemo();
}

// Screen-specific review checks accompany the full interaction notes.
const reviews={
 home:['Đặt lời hẹn và nút Tạo tài khoản cùng một trục. Tranh đồi nằm bên phải, phần chữ không đè lên ảnh.','Ẩn ảnh và thử đọc từ trên xuống. Vẫn thấy lợi ích chính cùng lối đăng nhập và đăng ký.'],
 login:['Ưu tiên ô tên, mật khẩu và nút đăng nhập. Đặt nút hiện mật khẩu bên trong mép phải ô nhập.','Dùng bàn phím đi hết biểu mẫu. Khi đăng nhập lỗi, tên được giữ lại và thông báo được đọc một lần.'],
 register:['Đặt yêu cầu mật khẩu ngay dưới ô. Lời nhắc về khóa nằm trước nút tạo.','Thử tên có chữ hoa, tên đã dùng và mật khẩu 7 ký tự. Mỗi trường hợp cần chỉ ra bước tiếp theo.'],
 inbox:['Tên và số chưa đọc dễ nhận ra trước dòng xem trước. Dấu chọn ở mép trái tách hàng đang mở khỏi hàng chưa đọc.','Thử tên 50 ký tự và hơn 99 tin chưa đọc. Rút gọn tên, giữ giờ và huy hiệu 99+ nguyên vẹn.'],
 direct:['Giữ nhịp trái và phải của tin. Trạng thái nhận, lỗi và trả lời nằm cạnh nội dung liên quan.','Gửi một đường dẫn rất dài, mất mạng rồi Thử lại. URL phải ngắt dòng và chỉ còn một tin sau khi kết nối lại.'],
 group:['Phân biệt người gửi bằng tên và vị trí. Tô đậm cả ký hiệu @ và tên người được nhắc.','Hai người dùng cùng biệt danh. Khi chọn @, phải nhận biết đúng tài khoản qua tên gốc.'],
 requests:['Nút Chấp nhận tin nhắn nổi bật hơn Chặn. Giải thích quan hệ bạn bè ngay trên hai nút.','So sánh phía nhận và phía gửi đủ 5 tin. Sau khi chấp nhận, cả hai nhắn được nhưng vẫn chưa là bạn.'],
 new:['Đặt con trỏ tại ô tìm. Giữ tên tài khoản sát avatar và nút Nhắn tin thẳng hàng bên phải.','Tìm tên không tồn tại, sửa truy vấn rồi đóng bằng Escape. Tiêu điểm trở về đúng nút soạn.'],
 create:['Tách người đã chọn khỏi kết quả tìm. Tổng số thành viên và nút tạo vẫn hiện khi danh sách dài.','Chọn hai người, đổi truy vấn và bỏ một người. Bộ đếm tính cả người tạo và cập nhật ngay.'],
 actions:['Hiện trích đoạn của tin trước menu. Ngăn Thu hồi với các thao tác khác bằng đường phân cách.','Mở menu trên tin nhận, tin đã thu hồi và tin tự gửi. Chỉ hiện thao tác hợp lệ trong từng trường hợp.'],
 files:['Mỗi thời điểm chỉ hiển thị một trong ba khay tệp, thu âm hoặc nghe lại. Giữ Hủy cách xa Gửi.','Dừng bản thu rồi nghe lại. Chưa gửi thì không được hiện tin thoại trong lịch sử.'],
 poll:['Xếp các phương án dọc, căn số phiếu bên phải. Dùng dấu kiểm đánh dấu phương án của mình.','Bỏ màu khi xem kết quả. Vẫn đọc được lựa chọn hiện tại, số phiếu từng phương án và tổng số người.'],
 info:['Công cụ thường dùng ở đầu bảng. Tách điều chỉnh riêng tư khỏi thao tác ảnh hưởng quan hệ.','Chọn xóa đoạn chat. Hộp xác nhận phải nêu rõ ai còn giữ lịch sử.'],
 groupinfo:['Gắn vai trò cạnh tên. Đặt Rời nhóm và Giải tán ở cuối, tránh đặt cạnh Thêm thành viên.','Xem ở vai trò thành viên thường. Không có nút giải tán, chuyển quyền hoặc thêm thành viên.'],
 members:['Luôn giữ tên tài khoản gốc dưới biệt danh. Menu của một người mở ngay cạnh hàng đó.','Chuyển quyền khi danh sách đang lọc. Hàng quản trị viên mới và menu người cũ phải cập nhật cùng lúc.'],
 search:['Đặt từ khóa trước bộ lọc. Dành phần lớn chiều cao cho kết quả và làm nổi bật từ khớp.','Chỉ lọc theo ngày, mở một tin rồi trở về. Giữ từ ngày, đến ngày và vị trí trong danh sách.'],
 media:['Ảnh dùng lưới, tệp và liên kết dùng hàng. Giữ phần mở rộng tệp khi phải rút gọn tên.','Mở tệp hết hạn và ảnh đã bị thu hồi. Không còn đường tải hoạt động hay bản xem trước cũ.'],
 pins:['Mỗi hàng ghi người gửi và thời điểm. Mục nhật ký có chủ thể và hành động cụ thể.','Mở tin ghim rồi trở về. Tin gốc được định vị đúng, không làm mất vị trí danh sách.'],
 contacts:['Mỗi dòng có một hành động chính theo quan hệ. Đếm lời mời ngay tại tên mục.','Chấp nhận một trong hai lời mời. Số đếm còn một, người vừa chấp nhận xuất hiện trong Bạn bè.'],
 notices:['Mỗi loại thông báo ghi sự kiện bằng chữ. Dành cả hàng làm lối đến nội dung tương ứng.','Tắt thông báo trên máy. Người dùng vẫn thấy lượt nhắc trong ứng dụng và mở đúng tin.'],
 history:['Gắn nhãn Gọi nhỡ cạnh thời gian. Tách nút gọi lại khỏi tên người để giảm chạm nhầm.','Lọc cuộc gọi nhỡ, mở cuộc gọi video trước đó. Phải biết đó là cuộc gọi video trước khi gọi lại.'],
 ring:['Tên và loại cuộc gọi đặt trên quyết định. Tách rõ Nhận với Từ chối bằng nhãn và vị trí.','Người gọi cúp trước khi người nhận bấm. Chuông dừng và nút nhận biến mất.'],
 call:['Đặt video của mình tránh vùng điều khiển. Nút đỏ kết thúc giữ vị trí khi các nút khác đổi trạng thái.','Thu nhỏ khi mic đang tắt rồi mở lại. Trạng thái mic và thời gian cuộc gọi phải được giữ.'],
 groupcall:['Căn tên ở cùng một góc của mỗi ô. Phân biệt Rời cuộc gọi và Kết thúc cho tất cả.','Thử vai trò quản trị nhóm nhưng không tạo cuộc gọi. Không được thấy nút kết thúc cho tất cả.'],
 settings:['Đưa đổi giao diện và quyền thông báo lên trước. Tách thao tác xóa tài khoản bằng khoảng trống.','Đổi sáng và tối. Tên, nút, ô nhập và liên kết vẫn đọc được. Trạng thái đã chọn có dấu hiệu ngoài màu.'],
 delete:['Đặt tên tài khoản và mốc 30 ngày ngay trước nút xác nhận. Đưa tiêu điểm ban đầu về Hủy.','Nhấn Enter khi hộp vừa mở. Không phát sinh yêu cầu xóa. Sau khi xác nhận thành công mới kết thúc phiên.']
};
function screenReview(id){
  const [layout,test]=reviews[id];
  return '<div class="review"><p><b>Điểm nhấn bố cục</b>'+layout+'</p><p><b>Tình huống nghiệm thu</b>'+test+'</p></div>';
}
