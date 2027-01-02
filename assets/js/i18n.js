/* Yanfa3 — the language layer.
   Arabic is the source copy and stays exactly as written; English lives here in one
   table keyed by that same string. Nothing in the app changes language by hand: a
   text node or an attribute that matches the table is swapped when English is on. */
(function () {
  'use strict';

  var DICT = {
    'ينفع': 'Yanfa3',
    'مستخدم': 'User',
    'رجوع': 'Back',
    'إلغاء': 'Cancel',
    'إغلاق': 'Close',
    'تمام': 'Done',
    'حفظ': 'Save',
    'بحث': 'Search',
    'مسح': 'Clear',
    'متابعة': 'Follow',
    'إلغاء المتابعة': 'Unfollow',
    'اختيار': 'Choose',
    'تأكيد': 'Confirm',
    'ليلي': 'Night',
    'عاجي': 'Ivory',
    'أزرق ليلي': 'Midnight',
    'أخضر': 'Forest',
    'نبيتي': 'Burgundy',
    'رملي': 'Sand',
    'رمادي': 'Slate',
    'وردي': 'Rose',
    'بنفسجي': 'Violet',
    'نيون': 'Neon',
    'خروج': 'Sign out',
    'البلاغات': 'Reports',
    'الإدارة': 'Admin',
    'رسالة': 'Message',
    'فيديو': 'Video',
    'بلاغ': 'Report',
    'بلاغ على فيديو': 'Report on a video',
    'سبام': 'Spam',
    'إساءة': 'Abuse',
    'سبب تاني': 'Other reason',
    'من غير نص': 'No text',
    'بلّغ': 'Reported by',
    'اتفلتر': 'filtered',
    'مفيش بلاغات. أي بلاغ على فيديو أو رسالة هيظهر هنا.': 'No reports. Any report on a video or a message shows up here.',
    'اللغة هتتغير لما تقفل التطبيق وتفتحه تاني': 'The language changes when you close the app and open it again',
    'متأكد إنك عايز تخرج من الحساب؟': 'Are you sure you want to sign out?',
    'هترجع تاني في أي وقت لما تسجّل دخول.': 'You can come back any time by signing in again.',
    'الإشعارات': 'Notifications',
    'لسه مفيش إشعارات. أول ما حد يتابعك أو يعمل إعجاب أو تعليق على فيديو من فيديوهاتك، هيظهر هنا.': 'No notifications yet. When someone follows you, likes or comments on one of your videos, it shows up here.',
    'بدأ يتابعك': 'started following you',
    'عمل إعجاب على فيديو': 'liked your video',
    'كتب تعليق على فيديو': 'commented on your video',
    'الآن': 'now',
    'د': 'm',
    'س': 'h',
    'متابَع': 'Following',
    'متابعين': 'Followers',
    'متابَعين': 'Following',
    'متابع': 'Follower',
    'إعجاب': 'Like',
    'إعجابات': 'Likes',
    'أعجبني': 'Like',
    'تعليقات': 'Comments',
    'التعليقات': 'Comments',
    'ريبوست': 'Repost',
    'ريبوستات': 'Reposts',
    'شيل الريبوست': 'Undo repost',
    'محفوظ': 'Saved',
    'محفوظات': 'Saved',
    'الفيديوهات': 'Videos',
    'فيديو': 'Video',
    'فيديو على ينفع': 'A video on Yanfa3',
    'مشاركة': 'Share',
    'مشاركة الفيديو': 'Share video',
    'انسخ اللينك': 'Copy link',
    'اللينك اتنسخ': 'Link copied',
    'شارك': 'Share',
    'إبلاغ': 'Report',
    'إبلاغ عن الرسالة': 'Report message',
    'إبلاغ عن رسالة': 'Report a message',
    'إساءة': 'Abuse',
    'سبام': 'Spam',
    'محتوى غير مناسب': 'Inappropriate content',
    'تهديد': 'Threat',
    'مش مهتم': 'Not interested',
    'إرسال': 'Send',
    'إرسال إلى': 'Send to',
    'الحساب': 'Account',
    'حسابي': 'Profile',
    'حسابك': 'Your account',
    'زائر': 'Guest',
    'تعديل الحساب': 'Edit account',
    'تعديل الاسم والصورة': 'Edit name and photo',
    'غيّر الصورة': 'Change photo',
    'غيّر صورتك': 'Change your photo',
    'الاسم': 'Name',
    'اسمك': 'Your name',
    'نبذة': 'Bio',
    'اكتب حاجة عنك في سطرين': 'Say something about yourself',
    'تفاصيل (اختياري)': 'Details (optional)',
    'مثال: طالب، القاهرة': 'e.g. Student, Cairo',
    'لينك (اختياري)': 'Link (optional)',
    'لينك الحساب': 'Profile link',
    'لينك حسابك': 'Your profile link',
    'QR حسابك': 'Your QR',
    'أي حد يفتح اللينك ده يلاقي حسابك على ينفع.': 'Anyone who opens this link finds your account on Yanfa3.',
    'من غير يوزر': 'no username yet',
    'مش داخل بحساب': 'not signed in',
    'الإعدادات': 'Settings',
    'اللغة': 'Language',
    'الصوت': 'Sound',
    'المظهر': 'Theme',
    'التطبيق': 'App',
    'صفحات': 'Pages',
    'صفحة': 'Page',
    'خروج من الحساب': 'Sign out',
    'خرجت من الحساب': 'Signed out',
    'أندرويد': 'Android',
    'حمّل التطبيق': 'Get the app',
    'تحميل': 'Download',
    'نسخة الأندرويد — بتثبّت على طول.': 'Android build — installs straight away.',
    'العربية': 'Arabic',
    'English': 'English',
    'مفتوح': 'On',
    'مكتوم': 'Muted',
    'داكن': 'Dark',
    'فاتح': 'Light',
    'عن ينفع': 'About Yanfa3',
    'الخصوصية': 'Privacy',
    'شروط الاستخدام': 'Terms of use',
    'الرئيسية': 'Home',
    'الرسائل': 'Messages',
    'رفع فيديو': 'Upload',
    'التنقل': 'Navigation',
    'الفيد': 'Feed',
    'لك': 'For you',
    'القناة': 'Channel',
    'القسم': 'Category',
    'الأقسام': 'Categories',
    'الكل': 'All',
    'اسحب لفوق للفيديو اللي بعده': 'Swipe up for the next video',
    'اضغط للصوت': 'Tap for sound',
    'الصوت شغال': 'Sound on',
    'الصوت الأصلي — ': 'Original sound — ',
    'من جهازك': 'From your device',
    'مش متاح يتشغّل جوه التطبيق': 'Cannot play inside the app',
    'افتح على يوتيوب': 'Open on YouTube',
    'بدون عنوان': 'Untitled',
    'محتوى ينفعك': 'Content that benefits you',
    'يلا نبدأ': 'Let us start',
    'تسجيل الإبلاغ': 'Sending the report',
    'وصلنا إبلاغك، شكرًا': 'Report received, thank you',
    'أنت': 'You',
    'أنت: ': 'You: ',
    'شوفه في الفيد': 'Open in the feed',
    'الفيديو مش موجود دلوقتي': 'That video is not available now',
    'بنجهز الفيديو للمشاركة...': 'Preparing the video…',
    'مش لاقي الفيديو ده': 'Cannot find that video',
    'مش لاقي لينك للفيديو ده': 'No link for that video',
    'اتبعتت في الرسائل': 'Sent in messages',
    'مش هتشوف الفيديو ده تاني': 'You will not see this video again',
    'الفيديو ده على تليفونك بس — مش بيتشارك': 'This video is only on your phone, so it cannot be shared',
    'مش قادر أجهز الفيديو كملف دلوقتي. ده لينك الفيديو، ابعته زي ما تحب.': 'Cannot prepare the file right now. Here is the video link — send it however you like.',
    'الفيديو كبير أوي ينزل كملف على التليفون. ده لينك الفيديو، ولو بعته من التطبيقات هيفتح هنا.': 'The video is too big to hand over as a file. Here is the link — it opens here when tapped.',
    'مش قادر أجهز الفيديو كملف على التليفون ده — ': 'Cannot prepare the file on this phone — ',
    'بنجهز الستوري...': 'Preparing your story…',
    'الستوري اتنشر — هيختفي بعد ٢٤ ساعة': 'Story posted — it disappears in 24 hours',
    'ستوريك': 'Your story',
    'ستوري': 'Story',
    'مش قادر يشغّل الفيديو هنا': 'Cannot play the video here',
    'جرب تاني': 'Try again',
    'جرّب تاني': 'Try again',
    'الرسائل محتاجة اتصال': 'Messages need a connection',
    'الفيديو اتنشر': 'Video posted',
    'لينك الفيديو جاهز — ابعته لحد على طول.': 'The video link is ready — send it to anyone.',
    'مجموعة': 'Group',
    'مجموعة جديدة': 'New group',
    'محادثة': 'Chat',
    'محادثات': 'Chats',
    'الناس': 'People',
    'اسم المجموعة': 'Group name',
    'إضافة أعضاء': 'Add members',
    'إضافة الأعضاء': 'Adding members',
    'إضافة': 'Add',
    'اسم أو يوزر': 'Name or username',
    'اكتب رسالة': 'Write a message',
    'اكتب تعليق مفيد...': 'Write something useful…',
    'مفيش محادثات لسه': 'No chats yet',
    'دوّر على حد من فوق وابعتله أول رسالة.': 'Find someone above and send the first message.',
    'مفيش رسائل لسه — ابدأ بأول رسالة.': 'No messages yet — start the conversation.',
    'مفيش محفوظات لسه': 'Nothing saved yet',
    'دوس على أيقونة الحفظ في أي فيديو، وهتلاقيه هنا.': 'Tap save on any video and it lands here.',
    'مفيش إعجابات لسه': 'No likes yet',
    'الفيديوهات اللي بتعجبك بتتجمع هنا.': 'The videos you like collect here.',
    'مفيش ريبوستات لسه': 'No reposts yet',
    'لما تعمل ريبوست لفيديو، هيتجمع هنا على حسابك.': 'Repost a video and it collects here on your account.',
    'مفيش فيديوهات رفعتها لسه': 'You have not uploaded anything yet',
    'ارفع فيديو من جهازك وبيظهر هنا وفي الفيد.': 'Upload a video from your phone and it shows here and in the feed.',
    'روح للفيد': 'Go to the feed',
    'ارفع فيديو': 'Upload a video',
    'عشان تبعت فيديو، سجّل دخولك الأول': 'Sign in to send a video',
    'عشان تبلّغ، سجّل دخولك الأول': 'Sign in to report',
    'عشان تنشر ستوري، سجّل دخولك الأول': 'Sign in to post a story',
    'عشان تتابع حد، سجّل دخولك الأول': 'Sign in to follow someone',
    'عشان تعدّل حسابك، سجّل دخولك الأول': 'Sign in to edit your account',
    'سجّل دخولك عشان تعدّل حسابك': 'Sign in to edit your account',
    'عشان يبقى لحسابك لينك، سجّل دخولك الأول': 'Sign in to get a profile link',
    'سجّل دخولك الأول عشان يبقى لحسابك لينك': 'Sign in to get your profile link',
    'مش هتقدر تتابع نفسك': 'You cannot follow yourself',
    'ده حسابك أنت': 'This is your own account',
    'مفيش ناس': 'No people yet',
    'لسه مفيش ناس — تابع حد أو ابعت رسالة وهتلاقيهم هنا.': 'No people yet — follow someone or send a message and they show up here.',
    'الستوري صورة — اختار صورة من المعرض': 'A story is a photo — pick one from your gallery',
    'ستوري جديد': 'New story',
    'صورة من المعرض': 'Photo from gallery',
    'فيديو من المعرض': 'Video from gallery',
    'سجّل فيديو بصوتك': 'Record a video with your voice',
    'تسجيل ستوري': 'Record a story',
    'اقفل التسجيل': 'Stop recording',
    'ابدأ التسجيل': 'Start recording',
    'نشر الستوري': 'Post the story',
    'أعيد التسجيل': 'Record again',
    'سجّل لحد ٢٠ ثانية — الصوت بيتسجل مع الصورة': 'Up to 20 seconds — your voice is recorded with the picture',
    'ده مش صورة — اختار صورة أو فيديو': 'That is not a photo — pick a photo or a video',
    'المتصفح ده مش بيسجّل فيديو — اختار فيديو من المعرض': 'This browser cannot record video — pick one from the gallery',
    'محتاج إذن الكاميرا والميكروفون عشان تسجّل': 'Recording needs camera and microphone permission',
    'التسجيل مش شغال على الجهاز ده': 'Recording does not work on this device',
    'التسجيل طلع فاضي — جرّب تاني': 'The recording came out empty — try again',
    'الفيديو كبير — سجّل واحد أقصر': 'That video is too big — record a shorter one',
    'بنرفع الفيديو...': 'Uploading the video…',
    'الستوري محتاج اتصال': 'Stories need a connection',
    'اختار صورة': 'Pick a photo',
    'الصورة دي مش قابلة للاستخدام — جرّب صورة تانية من المعرض': 'That photo cannot be used — try another one'
  };

  Object.assign(DICT, {
  "اختار فيديو من الجهاز":  "Pick a video from your phone",
  "MP4 أو MOV — رأسي أفضل، لحد ٣ دقايق":  "MP4 or MOV — vertical is best, up to 3 minutes",
  "تشغيل":  "Play",
  "صورة الغلاف":  "Cover image",
  "اختار صورة الغلاف":  "Pick a cover image",
  "صورة الغلاف المختارة":  "Cover image selected",
  "اسحب لحد اللحظة اللي تعجبك. الصورة دي هي اللي هتظهر في الفيد.":  "Drag to the moment you like. This frame is what shows in the feed.",
  "العنوان":  "Title",
  "اكتب عنوان قصير وواضح":  "Write a short, clear title",
  "اسم القناة":  "Channel name",
  "مين يشوفه":  "Who can see it",
  "مين يشوف الفيديو":  "Who can see the video",
  "عام":  "Public",
  "خاص":  "Private",
  "الحفظ والتعليقات على جهازك. النشر بيظهر لكل الناس ومحتاج حساب.":  "Saves and comments stay on your phone. Posting shows it to everyone and needs an account.",
  "الفيديو بيطلع لكل الناس في الفيد. النشر محتاج تكون داخل بحسابك.":  "The video goes to everyone in the feed. Posting needs you signed in.",
  "القسم":  "Category",
  "العام بيظهر لكل الناس في الفيد.":  "Public shows it to everyone in the feed.",
  "انشر في الفيد":  "Post to the feed",
  "الخاص بيفضل على تليفونك — محدش يشوفه غيرك.":  "Private stays on your phone — nobody else sees it.",
  "احفظ على تليفونك":  "Save on your phone",
  "اختار فيديو الأول":  "Pick a video first",
  "سجّل دخولك الأول عشان ننشر باسمك":  "Sign in so we can post under your name",
  "اكتب عنوان للفيديو":  "Write a title for the video",
  "قناتي":  "My channel",
  "الفيديو اتحفظ على تليفونك — محدش تاني بيشوفه":  "Saved on your phone — nobody else sees it",
  "برفع الفيديو":  "Uploading",
  "الفيديو اتنشر وظهر في الفيد":  "Posted and showing in the feed",
  "— الفيديو محفوظ على جهازك":  " — the video is saved on your phone",
  "الفيديو محفوظ على جهازك":  "The video is saved on your phone",
  "الملف ده مش فيديو":  "That file is not a video",
  "الفيديو أكبر من ٩٥ ميجا":  "The video is over 95 MB",
  "مش قادر أوصل — اتأكد من النت وجرب تاني":  "Cannot reach the server — check your connection and try again",
  "المتصفح مش بعت حجم الملف — جرب تاني":  "The browser did not send the file size — try again",
  "اكتب عنوان للفيديو واختار قسم":  "Write a title and pick a category",
  "الرفع مش مسموح من المكان ده":  "Upload is not allowed from here",
  "الرفع مش شغال دلوقتي — جرب تاني بعد شوية":  "Upload is down — try again in a bit",
  "جيتهاب رفض الرفع — جرب تاني":  "GitHub rejected the upload — try again",
  "الرفع فشل — جرب تاني":  "Upload failed — try again",
  "مش قادر أحفظ الفيديو على الجهاز":  "Cannot save the video to your phone",
  "الصورة دي مش قابلة للاستخدام":  "That image cannot be used",
  "الصورة دي مش قابلة للاستخدام — جرّب صورة تانية":  "That image cannot be used — try another one",
  "اختار ملف فيديو":  "Pick a video file",
  "الفيديو أطول من ٣ دقايق — ممكن ترفعه بس الأفضل تقصّه":  "The video is over 3 minutes — you can upload it, but shorter is better",
  "اسمك وصورتك":  "Your name and photo",
  "الاسم والصورة اتحدّثوا":  "Name and photo updated",
  "اتحفظ على جهازك — هيظهر هنا على طول":  "Saved on your phone — it shows here from now on",
  "اكتب اسمك الأول":  "Write your name first",
  "الاسم والصورة والنبذة بيظهروا على حسابك، ولو غيّرت الاسم أو الصورة بيتغيّروا على فيديوهاتك القديمة كمان.":  "Your name, photo and bio show on your account. Changing the name or photo updates your older videos too.",
  "اسمك وصورتك بيظهروا على كل فيديو تنشره.":  "Your name and photo show on every video you post.",
  "دلوقتي":  "now",
  "دقيقة":  "min",
  "ساعة":  "h",
  "يوم":  "d",
  "أمس":  "Yesterday",
  "الأحد":  "Sunday",
  "الاثنين":  "Monday",
  "الثلاثاء":  "Tuesday",
  "الأربعاء":  "Wednesday",
  "الخميس":  "Thursday",
  "الجمعة":  "Friday",
  "السبت":  "Saturday",
  "م":  "PM",
  "ص":  "AM",
  "أنت: ":  "You: ",
  "ابدأ المحادثة":  "Start the chat",
  "مراسلة":  "Message",
  "مش قادر أجيب المحادثات":  "Cannot load your chats",
  "جرّب تقفل الصفحة وتفتحها تاني.":  "Close the page and open it again.",
  "لحظة…":  "One moment…",
  "بنجيب محادثاتك.":  "Loading your chats.",
  "مفيش حد بالاسم ده. جرّب اسم تاني أو يوزر.":  "Nobody with that name. Try another name or a username.",
  "دوّر على حد":  "Find someone",
  "الرسائل محتاجة حساب":  "Messages need an account",
  "سجّل دخولك عشان تشوف رسايلك وتبعت لحد.":  "Sign in to see your messages and send to people.",
  "سجّل دخولك":  "Sign in",
  "فتح محادثة جديدة":  "Open a new chat",
  "بتبعت":  "Sending",
  "اتبعتت":  "Sent",
  "مش قادر أجيب الرسائل دلوقتي. جرّب ترجع وتفتح المحادثة تاني.":  "Cannot load messages right now. Go back and open the chat again.",
  "هيوصل كده: ":  "Arrives as: ",
  "إرسال الرسالة":  "Send the message",
  "اختار سبب الإبلاغ":  "Pick a reason",
  "المجموعة دي مش متاحة ليك":  "That group is not available to you",
  "عشان تعمل مجموعة، سجّل دخولك الأول":  "Sign in to create a group",
  "مختار":  "selected",
  "اختار الأعضاء":  "Pick members",
  "مفيش أعضاء غيرك":  "No members but you",
  "مفيش حد تاني تضيفه":  "Nobody left to add",
  "مفيش حد تطابق":  "Nobody matched",
  "المالك":  "Owner",
  "شيل من المجموعة":  "Remove from group",
  "اعمل المجموعة":  "Create the group",
  "اكتب اسم للمجموعة":  "Write a name for the group",
  "اختار عضو واحد على الأقل":  "Pick at least one member",
  "عمل المجموعة":  "Creating the group",
  "اختار حد تضيفه":  "Pick someone to add",
  "اتضافوا للمجموعة":  "Added to the group",
  "المجموعة محتاجة عضوين على الأقل":  "A group needs at least two members",
  "اتشال من المجموعة":  "Removed from the group",
  "شيل العضو":  "Remove the member",
  "خرجت من المجموعة":  "You left the group",
  "اتحذفت المجموعة":  "Group deleted",
  "متأكد؟ دوس تاني":  "Sure? Tap again",
  "حذف المجموعة":  "Delete the group",
  "الخروج من المجموعة":  "Leave the group",
  "عضو":  "member",
  "المجموعة":  "Group",
  "صورة المجموعة":  "Group photo",
  "خروج":  "Sign out",
  "متصل بحسابك":  "Signed in",
  "فيديوهاتك اللي تنشرها بتظهر لكل الناس.":  "The videos you post show to everyone.",
  "انشر فيديوهاتك وشوف اللي الناس رفعته.":  "Post your videos and see what people uploaded.",
  "الحساب مش متاح دلوقتي. كل حاجة شغالة على جهازك.":  "Accounts are unavailable now. Everything works on your phone.",
  "لسه مش داخل بحساب — تقدر تتفرج وتحفظ، والنشر محتاج حساب.":  "Not signed in — you can watch and save; posting needs an account.",
  "خرجت من حسابك":  "You signed out",
  "مش مسموح دلوقتي — ":  "Not allowed right now — ",
  "النت واقع، جرّب تاني":  "The network is down, try again",
  "مش راضي يتم دلوقتي — ":  "Cannot do it right now — ",
  "بنكمل تسجيل الدخول…":  "Finishing sign-in…",
  "مش قادر أسجّل دخولك دلوقتي":  "Cannot sign you in right now",
  "سجّل دخولك الأول":  "Sign in first",
  "الإعجاب مش راضي يتسجّل — ":  "The like did not save — ",
  "الإعجاب اتسجّل":  "Like saved",
  "الريبوست مش راضي يتسجّل — ":  "The repost did not save — ",
  "الريبوست اتحفظ على حسابك":  "Repost saved to your account",
  "اتشال الريبوست":  "Repost removed",
  "المتابعة مش راضية تتسجّل — ":  "The follow did not save — ",
  "بقيت متابع ":  "Now following ",
  "شيلت المتابعة":  "Unfollowed",
  "عشان تعجب بفيديو، سجّل دخولك الأول":  "Sign in to like a video",
  "عشان تعمل ريبوست، سجّل دخولك الأول":  "Sign in to repost",
  "عشان تبعت رسالة، سجّل دخولك الأول":  "Sign in to send a message",
  "عشان تكتب تعليق، سجّل دخولك الأول":  "Sign in to comment",
  "التعليق مش راضي ينزل — ":  "The comment did not post — ",
  "التعليق مش راضي ينزل دلوقتي":  "The comment cannot be posted right now",
  "اتضاف تعليقك":  "Comment added",
  "اتحفظ — هتلاقيه في المحفوظات":  "Saved — you will find it in Saved",
  "اتشال من المحفوظات":  "Removed from saved",
  "اتلغى":  "Canceled",
  "رابط التحميل لسه مش جاهز — هيبقى هنا قريب":  "The download link is not ready yet — it will be here soon",
  "حسابي على ينفع":  "My account on Yanfa3",
  "مفيش تعليقات لسه — كن أول واحد يكتب حاجة مفيدة.":  "No comments yet — be the first to say something useful.",
  "مفيش نتايج":  "No results",
  "جرّب كلمة تانية، أو شوف الأقسام من فوق.":  "Try another word, or look at the categories above.",
  "دوّر على فيديو، قناة، أو موضوع":  "Search a video, channel or topic",
  "اكتب كلمة: قرآن، علم، مهارات، أو اسم قناة.":  "Type a word: Quran, science, skills, or a channel name.",
  "خلصت كل الفيديوهات":  "You have seen every video",
  "خلصت فيديوهات":  "That is the end",
  "شفت كل اللي في ينفع دلوقتي (":  "You have seen everything on Yanfa3 right now (",
  "شفت كل اللي في القسم ده (":  "You have seen everything in this category (",
  "فيديو). ارجع من الأول، أو بص على اللي حفظته.":  " videos). Go back to the start, or look at what you saved.",
  "فيديو). جرّب قسم تاني، أو ارجع للأول.":  " videos). Try another category, or go back to the start.",
  "فيديو في القائمة":  "videos in the list",
  "مفيش قنوات متابَعَة":  "No followed channels",
  "لمّا تتابع قناة، فيديوهاتها الجديدة تظهر هنا.":  "Follow a channel and its new videos show here.",
  "مفيش فيديوهات هنا لسه":  "No videos here yet",
  "فاضي دلوقتي. جرّب قسم تاني، أو ارفع أول فيديو.":  "Empty for now. Try another category, or upload the first video.",
  "القائمة فاضية. ارفع فيديو من جهازك، أو ضيف للي بتتابعهم.":  "The list is empty. Upload a video from your phone, or add to who you follow.",
  "ينفع — فيديوهات تفيدك":  "Yanfa3 — videos that benefit you",
  "ينفع — منصة فيديوهات قصيرة لمحتوى يفيدك: علم، دين، مهارات.":  "Yanfa3 — short videos for content that benefits you: knowledge, faith, skills.",
  "فيديوهات قصيرة لمحتوى ينفعك: قرآن وذكر، علم، مهارات، وحاجات تتعلمها في دقيقة.":  "Short videos for content that benefits you: Quran and remembrance, knowledge, skills, things you learn in a minute.",
  "مش سكرول بلا آخر. كل فيديو له فايدة، ولما تخلص كل حاجة، التطبيق بيقولك خلصت.":  "Not endless scrolling. Every video has a point, and when you are done the app tells you so.",
  "معاينة":  "Preview",
  "الكل":  "All",
    'أهلاً بيك في ينفع': 'Welcome to Yanfa3',
    'أوافق على الخصوصية وشروط الاستخدام': 'I agree to the privacy policy and the terms',
    'اختار اسم المستخدم': 'Choose your username',
    'اختياري. لو مش عايز، هنحط أول حرف من اسمك.': 'Optional. If you skip it, we use the first letter of your name.',
    'استخدم': 'Use',
    'اسحب لحد اللحظة اللي تعجبك. الصورة دي هي اللي تظهر قبل ما الفيديو يشتغل.': 'Drag to the moment you like. This picture shows before the video plays.',
    'اسم المستخدم': 'Username',
    'اسمك اللي هيظهر': 'The name people see',
    'اقرا الخصوصية': 'Read the privacy policy',
    'اقرا شروط الاستخدام': 'Read the terms of use',
    'اكتب الاسم اللي الناس تشوفه على حسابك وفيديوهاتك.': 'Write the name people see on your account and videos.',
    'الحسابات المحظورة': 'Blocked accounts',
    'المحظورين': 'Blocked',
    'الناس هتلاقيك بيه، وبيبقى واحد لكل حساب. حروف إنجليزي وأرقام ونقطة وشرطة، من غير مسافات.': 'People find you with it, one per account. English letters, digits, dot and dash, no spaces.',
    'امسح الكود وافتح الفيديو': 'Scan the code and open the video',
    'انشر الستوري': 'Post the story',
    'بيمسح بس الصفوف اللي كتبتها حسابات التجربة اللي أنا عملتها. أي حاجة ليك أو لناس حقيقية مش هتتلمس.': 'Only rows written by the test accounts I made are deleted. Nothing of yours or of real people is touched.',
    'تطبيق فيديوهات قصيرة للمحتوى اللي بيفيد: دين، علم، مهارات، وحاجات تتعلمها في دقيقة. الفيديو بيطلع لكل الناس، وتقدر تحفظ وتتابع وتبعت اللي يعجبك.': 'Short videos for content that helps: religion, science, skills, things you learn in a minute. Videos go to everyone, and you can save, follow and share what you like.',
    'تعديل': 'Edit',
    'تعديل الفيديو': 'Edit video',
    'تنظيف بيانات التجربة': 'Clean test data',
    'حذف': 'Delete',
    'حظر': 'Block',
    'خاص — أنا بس': 'Private — only me',
    'خلصت، افتح التطبيق': 'Done, open the app',
    'صورة حسابك': 'Your account photo',
    'عشان تستخدم ينفع، لازم توافق على الخصوصية وشروط الاستخدام. اقراهم الأول، وبعدين وافق.': 'To use Yanfa3 you have to agree to the privacy policy and the terms. Read them first, then agree.',
    'غيّر الغلاف': 'Change the cover',
    'فيديوهات قصيرة لمحتوى ينفعك: قرآن وذكر، علم، مهارات، لغات، صحة، وطبخ.': 'Short videos for content that helps you: Quran and remembrance, science, skills, languages, health and cooking.',
    'قبل ما نكمل': 'Before we continue',
    'قص الصورة': 'Crop the picture',
    'كمل': 'Continue',
    'مش سكرول بلا آخر. كل فيديو له فايدة، ولما تخلص هتعرف إنك خلصت.': 'Not endless scrolling. Every video has a point, and when you finish you will know you finished.',
    'مش موافق': 'I do not agree',
    'مش هتقدر تكمل من غير موافقة. تقدر تقرا الصفحتين تاني وتوافق، أو تخرج من الحساب.': 'You cannot continue without agreeing. You can read the two pages again and agree, or sign out.',
    'مفيش حاجة من بيانات التجربة لسه موجودة.': 'There is no test data left.',
    'مقفولة': 'Off',
    'من غير صورة': 'No picture',
    'موافق، كمل': 'I agree, continue',
    'مين يشوفه؟': 'Who can see it?',
    'مفتوح': 'On',
    'مقفول': 'Off',
    'رد': 'Reply',
    'إعجاب': 'Like',
    'بترد على ': 'Replying to ',
    'رد على ': 'Reply to ',
    'اتضاف تعليقك': 'Your comment was added',
    'الفيديو اتعدّل': 'Video updated',
    'الفيديو اتشال': 'Video deleted',
    'اكتب عنوان للفيديو': 'Write a title for the video',
    'اكتب تعليق مفيد...': 'Write a useful comment...',
    'اكتب تعليق مفيد': 'Write a useful comment',
    'الإعجاب مش راضي يتسجّل': 'The like could not be saved',
    'مفيش حساب بالاسم ده': 'No account with that name',
    'عشان تعجب بتعليق، سجّل دخولك الأول': 'Sign in first to like a comment',
    'حذف الفيديو': 'Delete video',
    'الفيديو هيتشال من الفيديو ومن البروفايل نهائي. متأكد؟': 'The video will be removed from the feed and the profile for good. Are you sure?',
    'الحذف مش راضي يتم — ': 'The delete did not go through — ',
    'التعديل مش راضي يتسجّل — ': 'The edit did not save — ',
    'إلغاء الرد': 'Cancel reply',
    'الأذان': 'Adhan',
    'إيقاف الأذان': 'Stop the adhan',
    'الأذان اتفتح': 'Adhan is on',
    'الأذان اتقفل': 'Adhan is off',
    'الفجر': 'Fajr',
    'الظهر': 'Dhuhr',
    'العصر': 'Asr',
    'المغرب': 'Maghrib',
    'العشاء': 'Isha',
    'دين': 'Religion',
    'علوم': 'Science',
    'مهارات': 'Skills',
    'لغات': 'Languages',
    'صحة': 'Health',
    'طبخ': 'Cooking',
    'عام': 'Public',
    'خاص': 'Private',
    'تشغيل': 'Play',
    'تكبير': 'Zoom',
    'مفيش نتايج': 'No results',
    'العنوان': 'Title',
    'عنوان الفيديو': 'Video title',
    'اسم القناة': 'Channel name',
    'صورة الغلاف': 'Cover picture',
    'صورة الغلاف المختارة': 'Chosen cover picture',
    'اختار صورة الغلاف': 'Choose a cover picture',
    'مين يشوف الفيديو': 'Who can see the video',
    'مين يشوفه': 'Who can see it',
    'سجّل دخولك': 'Sign in',
    'أول مرة': 'First time',
    'معاينة الستوري': 'Story preview',
    'انشر في الفيد': 'Post to the feed',
    'صورة المجموعة': 'Group picture',
    'دوّر على حد': 'Search for someone',
    'اختار فيديو من الجهاز': 'Choose a video from your device',
    'اكتب عنوان قصير وواضح': 'Write a short, clear title',
    'اكتب حاجة تحب الناس تشوفها': 'Write something you want people to see',
    'دوّر على فيديو، قناة، أو موضوع': 'Search a video, channel or topic',
    'ينفع — فيديوهات تفيدك': 'Yanfa3 — videos that help you',
    'اكتب كلمة: قرآن، علم، مهارات، أو اسم قناة.': 'Type a word: Quran, science, skills, or a channel name.',
    'جرّب كلمة تانية، أو شوف الأقسام من فوق.': 'Try another word, or look at the categories above.',
    'MP4 أو MOV — رأسي أفضل، لحد ٣ دقايق': 'MP4 or MOV — vertical is better, up to 3 minutes',
    'الفيديو بيطلع لكل الناس في الفيد. النشر محتاج تكون داخل بحسابك.': 'The video shows to everyone in the feed. Posting needs you to be signed in.',
    'الحفظ والتعليقات على جهازك. النشر بيظهر لكل الناس ومحتاج حساب.': 'Saves and comments stay on your phone. Posting shows to everyone and needs an account.',
    'العام بيظهر لكل الناس في الفيد.': 'Public shows to everyone in the feed.',
    'الاسم والصورة والنبذة بيظهروا على حسابك، ولو غيّرت الاسم أو الصورة بيتغيّروا على فيديوهاتك القديمة كمان.': 'Your name, picture and bio show on your profile. If you change the name or picture, they change on your older videos too.',
    'QR الفيديو': 'Video QR',
    'صلاة الفجر': 'Fajr prayer',
    'صلاة الظهر': 'Dhuhr prayer',
    'صلاة العصر': 'Asr prayer',
    'صلاة المغرب': 'Maghrib prayer',
    'صلاة العشاء': 'Isha prayer',
    'الصوت': 'Sound',
    'الصوت الأصلي': 'Original sound',
    'اختار الصوت': 'Choose a sound',
    'التسجيل اللي في الفيديو نفسه': 'The recording in the video itself',
    'صوت': 'Sound',
    'رقم الموبايل (اختياري)': 'Phone number (optional)',
    'بينفع تلاقي أصحابك اللي عندهم ينفع. الرقم بيتخزن مشفّر، ومحدش يشوفه — لا في حسابك ولا في البحث.': 'It helps you find friends who are on Yanfa3. The number is stored encrypted and nobody sees it, not on your profile and not in search.',
    'رقمك متسجل ومشفّر. اكتب رقم جديد لو عايز تغيّره، أو سيبه فاضي.': 'Your number is saved and encrypted. Type a new one to change it, or leave it empty.',
    'رقم الموبايل': 'Phone number',
    'الميكروفون': 'Microphone',
    'الافتراضي': 'Default',
    'اتكلم عادي وشوف المؤشر بيتحرك.': 'Talk normally and watch the meter move.',
    'سجّل تجربة': 'Record a test',
    'اسمع نفسك': 'Hear yourself',
    'اختار الميكروفون': 'Choose the microphone',
    'مفيش ميكروفون ظاهر دلوقتي.': 'No microphone is visible right now.',
    'المستخدم دلوقتي': 'In use now',
    'المختار': 'Chosen',
    'وقف': 'Stop',
    'ميكروفون': 'Microphone',
});

  // English back to the Arabic source. Some text is written by the app while English is
  // on, so a switch back to Arabic cannot rely on the node remembering its original:
  // it has to recognise the English it is looking at.
  var REV = {};
  Object.keys(DICT).forEach(function (k) {
    var v = DICT[k];
    if (v && !REV[v]) REV[v] = k;
  });

  function back(text) {
    var raw = String(text);
    var t = raw.trim();
    if (!t) return raw;
    var hit = REV[t];
    return hit ? raw.replace(t, hit) : raw;
  }

  var PATTERNS = [
    [/^الصوت الأصلي — (.+)$/, 'Original sound — $1'],
    [/^أنت: (.+)$/, 'You: $1'],
    [/^بقيت متابع (.+)$/, 'Now following $1'],
    [/^هيوصل كده: (.+)$/, 'Arrives as: $1'],
    [/^شفت كل اللي في ينفع دلوقتي \((\d+)$/, 'You have seen everything on Yanfa3 right now ($1'],
    [/^شفت كل اللي في القسم ده \((\d+)$/, 'You have seen everything in this category ($1'],
    [/^(\d+) فيديو في القائمة$/, '$1 videos in the list'],
    [/^من (\d+) دقيقة$/, '$1 min ago'],
    [/^من (\d+) ساعة$/, '$1 h ago'],
    [/^من (\d+) يوم$/, '$1 d ago'],
    [/^(\d+) ريبوست$/, '$1 reposts'],
    [/^(\d+) عضو$/, '$1 members'],
    [/^(\d+) متابع$/, '$1 followers'],
    [/^(\d+) فيديو$/, '$1 videos']
  ];

  var SKIP = { SCRIPT: 1, STYLE: 1, TEXTAREA: 1, INPUT: 1, CODE: 1, PRE: 1 };

  function tr(text) {
    var raw = String(text);
    var trimmed = raw.trim();
    if (!trimmed) return raw;
    var hit = DICT[trimmed];
    if (hit) return raw.replace(trimmed, hit);
    for (var i = 0; i < PATTERNS.length; i++) {
      if (PATTERNS[i][0].test(trimmed)) return raw.replace(trimmed, trimmed.replace(PATTERNS[i][0], PATTERNS[i][1]));
    }
    return raw;
  }

  function isRTL() { return window.Yanfa3Lang !== 'en'; }

  var walking = false;
  var textState = new WeakMap();   // text node -> { orig, applied }
  var attrState = new WeakMap();   // element -> { attr: { orig, applied } }

  // every node keeps the text it was written with, so a switch can go both ways:
  // Arabic -> English translates it, English -> Arabic puts the original back
  function applyTextNode(node) {
    var en = !isRTL();
    var cur = node.nodeValue;
    var st = textState.get(node);
    if (!st || cur !== st.applied) st = { orig: cur, applied: cur };
    var next = en ? tr(st.orig) : back(st.orig);
    if (next !== cur) node.nodeValue = next;
    st.applied = next;
    textState.set(node, st);
  }

  function applyAttr(node, name) {
    var en = !isRTL();
    var cur = node.getAttribute(name);
    if (cur === null) return;
    var store = attrState.get(node) || {};
    var st = store[name];
    if (!st || cur !== st.applied) st = { orig: cur, applied: cur };
    var next = en ? tr(st.orig) : back(st.orig);
    if (next !== cur) node.setAttribute(name, next);
    st.applied = next;
    store[name] = st;
    attrState.set(node, store);
  }

  function applyAttrs(node) {
    ['placeholder', 'aria-label', 'title', 'alt'].forEach(function (a) { applyAttr(node, a); });
    if (node.tagName === 'INPUT' && (node.type === 'button' || node.type === 'submit')) {
      var en = !isRTL();
      var v = node.value;
      var store = attrState.get(node) || {};
      var st = store.value;
      if (!st || v !== st.applied) st = { orig: v, applied: v };
      var next = en ? tr(st.orig) : back(st.orig);
      if (next !== v) node.value = next;
      st.applied = next;
      store.value = st;
      attrState.set(node, store);
    }
  }

  function walkNode(root) {
    if (!root) return;
    if (root.nodeType === 3) { applyTextNode(root); return; }
    if (root.nodeType !== 1) return;
    if (SKIP[root.tagName]) return;
    if (root.hasAttribute && root.hasAttribute('data-no-i18n')) return;
    applyAttrs(root);
    for (var c = root.firstChild; c; c = c.nextSibling) walkNode(c);
  }

  function walk(root) {
    if (!root || walking) return;
    walking = true;
    try { walkNode(root); } finally { walking = false; }
  }

  var pending = false;
  function schedule() {
    if (pending) return;
    pending = true;
    setTimeout(function () {
      pending = false;
      // a walk that is already running would swallow this one: come back after it
      if (walking) { schedule(); return; }
      walk(document.body);
    }, 60);
  }

  window.Yanfa3I18n = {
    dict: DICT,
    tr: tr,
    apply: function () { walk(document.body); },
    setLang: function (lang) {
      window.Yanfa3Lang = (lang === 'en') ? 'en' : 'ar';
      walk(document.body);
    },
    watch: function () {
      walk(document.body);
      if (window.__yanfa3I18nWatch) return;
      window.__yanfa3I18nWatch = true;
      var obs = new MutationObserver(function (records) {
        for (var i = 0; i < records.length; i++) {
          var r = records[i];
          if ((r.addedNodes && r.addedNodes.length) || r.type === 'characterData') { schedule(); return; }
        }
      });
      obs.observe(document.body, { childList: true, subtree: true, characterData: true });
    }
  };
})();
