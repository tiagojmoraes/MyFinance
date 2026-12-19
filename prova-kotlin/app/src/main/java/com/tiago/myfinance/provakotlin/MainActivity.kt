package com.tiago.myfinance.provakotlin

import android.net.Uri
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.compose.setContent
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.animateContentSize
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.Spring
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.animation.core.spring
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.KeyboardArrowLeft
import androidx.compose.material.icons.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.List
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Snackbar
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalViewConfiguration
import androidx.compose.ui.platform.ViewConfiguration
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.text.Normalizer
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlin.math.abs
import kotlin.math.roundToInt

/*
 * Etapa 1: Fluxo real em Kotlin sobre cópia importada do backup.
 * Somente leitura: swipe e botões avisam e voltam, nada é gravado.
 */

private val Hero = Color(0xFF064E3B)
private val HeroDeep = Color(0xFF04382B)
private val Verde = Color(0xFF15803D)
private val VerdeClaro = Color(0xFF16A34A)
private val Vermelho = Color(0xFFDC2626)
private val Fundo = Color(0xFFF1F5F9)
private val ResumoFundo = Color(0xFFE7F4EC)
private val Cinza = Color(0xFF64748B)
private val Tinta = Color(0xFF1E293B)
private val Borda = Color(0xFFE2E8F0)

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContent { MaterialTheme { FluxoProva() } }
    }
}

private fun foldSearch(value: String): String =
    Normalizer.normalize(value.lowercase(), Normalizer.Form.NFD)
        .replace(Regex("\\p{Mn}+"), "")

private fun monthName(month: String): String {
    val names = listOf(
        "janeiro", "fevereiro", "março", "abril", "maio", "junho",
        "julho", "agosto", "setembro", "outubro", "novembro", "dezembro",
    )
    val m = month.substring(5, 7).toIntOrNull() ?: 1
    return "${names[m - 1]} de ${month.substring(0, 4)}"
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun FluxoProva() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val engineMutex = remember { Mutex() }
    var engine by remember { mutableStateOf<FluxoEngine?>(null) }
    var engineVersion by remember { mutableIntStateOf(0) }
    var backupName by remember { mutableStateOf<String?>(null) }
    var month by remember { mutableStateOf(monthOf(todaySP())) }
    var view by remember { mutableStateOf<MonthView?>(null) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var notice by remember { mutableStateOf<String?>(null) }
    var searchOpen by remember { mutableStateOf(false) }
    var query by remember { mutableStateOf("") }
    var expanded by remember { mutableStateOf<Set<String>>(emptySet()) }
    var collapseTarget by remember { mutableFloatStateOf(0f) }
    val collapse by animateFloatAsState(
        collapseTarget, spring(stiffness = Spring.StiffnessMediumLow), label = "resumo",
    )
    val listState = rememberLazyListState()

    fun proofNotice(action: String) {
        notice = "$action: prova somente leitura — nada foi gravado."
    }

    suspend fun installLoaded(loaded: LoadedBackup) {
        val newEngine = FluxoEngine(loaded.snapshot)
        engine = newEngine
        backupName = loaded.fileName
        val current = newEngine.currentMonth
        month = if (current < newEngine.firstFlowMonth) newEngine.firstFlowMonth else current
        view = null
        expanded = emptySet()
        query = ""
        engineVersion++
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.OpenDocument()) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        loading = true
        error = null
        scope.launch {
            try {
                val loaded = withContext(Dispatchers.IO) { BackupLoader.importFrom(context, uri) }
                installLoaded(loaded)
                notice = "Cópia importada. Lendo somente leitura, sem gravar nela."
            } catch (e: Exception) {
                error = e.message ?: "Não consegui ler esta cópia."
            } finally {
                loading = false
            }
        }
    }

    LaunchedEffect(Unit) {
        try {
            if (withContext(Dispatchers.IO) { BackupLoader.hasImported(context) }) {
                val loaded = withContext(Dispatchers.IO) { BackupLoader.loadImported(context) }
                installLoaded(loaded)
            }
        } catch (e: Exception) {
            error = e.message ?: "Não consegui reler a cópia importada."
        } finally {
            loading = false
        }
    }

    LaunchedEffect(engineVersion, month) {
        val currentEngine = engine ?: return@LaunchedEffect
        // Rajada de setas: só o mês final entra na conta pesada.
        delay(160)
        loading = true
        try {
            val loaded = withContext(Dispatchers.Default) {
                engineMutex.withLock { currentEngine.monthView(month) }
            }
            if (engine === currentEngine && month == loaded.month) {
                view = loaded
                error = null
            }
        } catch (e: Exception) {
            error = e.message ?: "Não consegui montar este mês."
        } finally {
            loading = false
        }
    }

    LaunchedEffect(notice) {
        if (notice != null) {
            delay(3000)
            notice = null
        }
    }

    // Grupo aberto recolhe sozinho em 20s, como no app atual.
    LaunchedEffect(expanded) {
        if (expanded.isEmpty()) return@LaunchedEffect
        val snapshot = expanded
        delay(20_000)
        expanded = expanded - snapshot
    }

    val nestedScroll = remember {
        object : NestedScrollConnection {
            override fun onPreScroll(available: Offset, source: NestedScrollSource): Offset {
                if (source == NestedScrollSource.UserInput) {
                    collapseTarget = (collapseTarget - available.y / 420f).coerceIn(0f, 1f)
                }
                return Offset.Zero
            }
        }
    }

    Scaffold(
        containerColor = Fundo,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = {
            Column(Modifier.background(Color.White).navigationBarsPadding()) {
                HorizontalDivider(color = Borda)
                NavigationBar(containerColor = Color.White, tonalElevation = 0.dp) {
                    NavigationBarItem(
                        selected = false,
                        onClick = { proofNotice("Início") },
                        icon = { Icon(Icons.Filled.Home, "Início") },
                        label = { Text("Início") },
                    )
                    NavigationBarItem(
                        selected = true,
                        onClick = {},
                        icon = { Icon(Icons.Filled.List, "Fluxo") },
                        label = { Text("Fluxo") },
                    )
                    NavigationBarItem(
                        selected = false,
                        onClick = { proofNotice("Cadastro") },
                        icon = { Icon(Icons.Filled.Person, "Cadastro") },
                        label = { Text("Cadastro") },
                    )
                    NavigationBarItem(
                        selected = false,
                        onClick = { proofNotice("Ajustes") },
                        icon = { Icon(Icons.Filled.Settings, "Ajustes") },
                        label = { Text("Ajustes") },
                    )
                }
            }
        },
        snackbarHost = {
            notice?.let { msg ->
                Snackbar(
                    Modifier.padding(12.dp),
                    action = { TextButton(onClick = { notice = null }) { Text("OK") } },
                ) { Text(msg) }
            }
        },
    ) { pad ->
        Column(Modifier.padding(pad).fillMaxSize()) {
            Box(
                Modifier.fillMaxWidth()
                    .clip(RoundedCornerShape(bottomStart = 24.dp, bottomEnd = 24.dp))
                    .background(Brush.verticalGradient(listOf(Hero, HeroDeep)))
                    .statusBarsPadding()
                    .padding(horizontal = 16.dp, vertical = 12.dp),
            ) {
                Column {
                    Text("Fluxo", color = Color.White, fontSize = 22.sp, fontWeight = FontWeight.Bold)
                    Text(
                        if (engine == null) "prova Kotlin · somente leitura" else monthName(month),
                        color = Color.White.copy(alpha = 0.78f), fontSize = 12.sp,
                    )
                }
                Row(Modifier.align(Alignment.CenterEnd), verticalAlignment = Alignment.CenterVertically) {
                    IconButton(onClick = { searchOpen = !searchOpen }) {
                        Icon(Icons.Filled.Search, "Buscar no mês", tint = Color.White)
                    }
                    IconButton(onClick = { proofNotice("Novo lançamento") }) {
                        Icon(Icons.Filled.Add, "Novo lançamento", tint = Color.White, modifier = Modifier.size(30.dp))
                    }
                }
            }

            if (engine == null) {
                EmptyBackup(
                    loading = loading,
                    error = error,
                    onPick = { picker.launch(arrayOf("*/*")) },
                )
                return@Column
            }

            Row(
                Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    "Cópia: ${backupName ?: "backup importado"} · somente leitura",
                    fontSize = 11.sp, color = Cinza, maxLines = 1, overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f),
                )
                TextButton(onClick = { picker.launch(arrayOf("*/*")) }) { Text("Trocar cópia") }
            }

            MonthCarousel(
                month = month,
                minMonth = engine!!.firstFlowMonth,
                currentMonth = engine!!.currentMonth,
                onMonthChange = { next ->
                    if (next != month) {
                        month = next
                        expanded = emptySet()
                    }
                },
            )

            if (searchOpen) {
                OutlinedTextField(
                    value = query,
                    onValueChange = { query = it },
                    placeholder = { Text("Buscar no mês") },
                    singleLine = true,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 4.dp),
                )
            }

            val currentView = view
            if (currentView == null) {
                Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally) {
                        CircularProgressIndicator(color = Hero)
                        Spacer(Modifier.height(10.dp))
                        Text("Montando ${monthName(month)}…", color = Cinza)
                    }
                }
                return@Column
            }

            ResumoMes(
                view = currentView,
                collapse = collapse,
                onToggle = { collapseTarget = if (collapseTarget > 0.5f) 0f else 1f },
                onProof = ::proofNotice,
            )

            if (loading) {
                LinearProgressIndicator(
                    Modifier.fillMaxWidth().padding(horizontal = 6.dp, vertical = 3.dp),
                    color = Hero, trackColor = Borda,
                )
            }
            error?.let { msg ->
                Text(msg, color = Vermelho, fontSize = 13.sp, modifier = Modifier.padding(10.dp))
            }

            val foldedQuery = foldSearch(query.trim())
            val queryDigits = query.filter { it.isDigit() }
            fun entryMatches(entry: FlowEntry): Boolean {
                if (foldedQuery.isEmpty()) return true
                if (foldSearch(entry.searchText).contains(foldedQuery)) return true
                if (entry.children.any { foldSearch(it.title + " " + it.subtitle).contains(foldedQuery) }) return true
                if (queryDigits.isNotEmpty() && abs(entry.signedCents).toString().contains(queryDigits)) return true
                return false
            }
            val visibleDays = currentView.days.mapNotNull { day ->
                val entries = day.entries.filter { entryMatches(it) }
                if (foldedQuery.isNotEmpty() && entries.isEmpty()) null else day.copy(entries = entries)
            }
            val today = todaySP()
            val showTodayDivider = foldedQuery.isEmpty() && month == engine!!.currentMonth
            val todayDividerIndex = remember(visibleDays, showTodayDivider) {
                if (!showTodayDivider) -1 else {
                    var index = 0
                    var found = -1
                    for (day in visibleDays) {
                        if (day.date <= today) { found = index; break }
                        index += 1 + day.entries.size
                    }
                    if (found >= 0) found else index
                }
            }
            LaunchedEffect(currentView.month, showTodayDivider) {
                if (showTodayDivider && todayDividerIndex >= 0) {
                    listState.scrollToItem(todayDividerIndex)
                } else {
                    listState.scrollToItem(0)
                }
            }

            LazyColumn(
                state = listState,
                modifier = Modifier.weight(1f).nestedScroll(nestedScroll),
                contentPadding = PaddingValues(horizontal = 6.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                var flatIndex = 0
                for (day in visibleDays) {
                    if (showTodayDivider && flatIndex == todayDividerIndex) {
                        item(key = "today-divider") { TodayDivider() }
                    }
                    item(key = "day-${day.date}") { DayHeader(day) }
                    flatIndex += 1
                    items(day.entries, key = { it.id }) { entry ->
                        EntryCard(
                            entry = entry,
                            expanded = entry.id in expanded,
                            onToggleExpand = {
                                expanded = if (entry.id in expanded) expanded - entry.id else expanded + entry.id
                            },
                            onProof = ::proofNotice,
                        )
                    }
                    flatIndex += day.entries.size
                }
                if (showTodayDivider && todayDividerIndex >= flatIndex) {
                    item(key = "today-divider-end") { TodayDivider() }
                }
                if (visibleDays.isEmpty()) {
                    item(key = "empty") {
                        Text(
                            if (foldedQuery.isEmpty()) "Nenhum lançamento neste mês." else "Nada encontrado neste mês.",
                            color = Cinza, modifier = Modifier.padding(16.dp),
                        )
                    }
                }
                item(key = "bottom-space") { Spacer(Modifier.height(28.dp)) }
            }
        }
    }
}

@Composable
private fun EmptyBackup(loading: Boolean, error: String?, onPick: () -> Unit) {
    Column(
        Modifier.fillMaxSize().padding(24.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.Center,
    ) {
        Text("Fluxo real, sem dado embutido", fontSize = 20.sp, fontWeight = FontWeight.Bold, color = Tinta)
        Spacer(Modifier.height(10.dp))
        Text(
            "Escolha uma cópia do backup exportada pelo MyFinance. " +
                "A prova copia o arquivo para dentro dela, lê somente leitura e projeta os meses em memória. " +
                "Nada é gravado na cópia nem no app atual.",
            color = Cinza, fontSize = 14.sp,
        )
        Spacer(Modifier.height(20.dp))
        if (loading) {
            CircularProgressIndicator(color = Hero)
        } else {
            Button(
                onClick = onPick,
                colors = ButtonDefaults.buttonColors(containerColor = Hero),
                modifier = Modifier.fillMaxWidth().height(52.dp),
            ) { Text("Escolher cópia do backup", fontWeight = FontWeight.Bold) }
        }
        error?.let {
            Spacer(Modifier.height(16.dp))
            Text(it, color = Vermelho, fontSize = 13.sp)
        }
    }
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MonthCarousel(
    month: String,
    minMonth: String,
    currentMonth: String,
    onMonthChange: (String) -> Unit,
) {
    var yearMode by remember { mutableStateOf(false) }
    var yearCursor by remember(month) { mutableStateOf(month.substring(0, 4)) }
    val months = remember(minMonth, month, currentMonth) {
        val end = maxOf(monthAdd(month, 12), monthAdd(currentMonth, 12))
        val out = mutableListOf<String>()
        var cursor = minMonth
        var guard = 0
        while (cursor <= end && guard < 1200) {
            out.add(cursor)
            cursor = monthAdd(cursor, 1)
            guard++
        }
        out
    }
    val years = remember(months, month, currentMonth) {
        val first = months.firstOrNull()?.substring(0, 4)?.toIntOrNull() ?: currentMonth.substring(0, 4).toInt()
        val last = maxOf(
            months.lastOrNull()?.substring(0, 4)?.toIntOrNull() ?: first,
            month.substring(0, 4).toInt() + 5,
            currentMonth.substring(0, 4).toInt() + 5,
        )
        (first..last).map { it.toString() }
    }
    val items = if (yearMode) years else months
    val selectedItem = if (yearMode) yearCursor else month
    val selectedIndex = items.indexOf(selectedItem).coerceAtLeast(0)
    val listState = rememberLazyListState()
    val scope = rememberCoroutineScope()
    var programmaticTarget by remember { mutableStateOf<Int?>(null) }

    LaunchedEffect(yearMode, selectedIndex, items.size) {
        if (items.isNotEmpty()) {
            programmaticTarget = selectedIndex
            listState.animateScrollToItem(selectedIndex)
        }
    }

    // Arrastar e soltar: o chip que assentou no centro vira o mês/ano.
    LaunchedEffect(listState, yearMode, items) {
        snapshotFlow { listState.isScrollInProgress }
            .distinctUntilChanged()
            .collect { scrolling ->
                if (scrolling || items.isEmpty()) return@collect
                val info = listState.layoutInfo
                if (info.visibleItemsInfo.isEmpty()) return@collect
                val center = (info.viewportStartOffset + info.viewportEndOffset) / 2
                val closest = info.visibleItemsInfo.minByOrNull { abs((it.offset + it.size / 2) - center) }
                    ?: return@collect
                if (programmaticTarget == closest.index) {
                    programmaticTarget = null
                    return@collect
                }
                val item = items.getOrNull(closest.index) ?: return@collect
                if (yearMode) {
                    if (item != yearCursor) yearCursor = item
                } else if (item != month) {
                    onMonthChange(item)
                }
            }
    }

    fun nudge(delta: Int) {
        if (yearMode) {
            val next = (selectedIndex + delta).coerceIn(0, years.lastIndex)
            yearCursor = years[next]
        } else {
            val next = monthAdd(month, delta)
            if (next >= minMonth) onMonthChange(next)
        }
    }

    val baseViewConfiguration = LocalViewConfiguration.current
    val holdViewConfiguration = remember(baseViewConfiguration) {
        object : ViewConfiguration by baseViewConfiguration {
            override val longPressTimeoutMillis: Long = 1200L
        }
    }
    CompositionLocalProvider(LocalViewConfiguration provides holdViewConfiguration) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IconButton(
            onClick = { nudge(-1) },
            enabled = yearMode || month > minMonth,
            modifier = Modifier.size(48.dp),
        ) {
            Icon(Icons.Filled.KeyboardArrowLeft, "Anterior", tint = Hero, modifier = Modifier.size(30.dp))
        }
        BoxWithConstraints(Modifier.weight(1f).height(48.dp)) {
            val chipWidth = 72.dp
            val sidePadding = ((maxWidth - chipWidth) / 2).coerceAtLeast(0.dp)
            // Pílula fixa no centro, atrás dos chips.
            Box(
                Modifier.align(Alignment.Center).width(chipWidth).height(40.dp)
                    .clip(RoundedCornerShape(50)).background(Hero),
            )
            LazyRow(
                state = listState,
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(horizontal = sidePadding),
                horizontalArrangement = Arrangement.spacedBy(0.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                itemsIndexed(items, key = { _, item -> "${if (yearMode) "y" else "m"}-$item" }) { index, item ->
                    val selected = index == selectedIndex
                    val isCurrent = if (yearMode) item == currentMonth.substring(0, 4) else item == currentMonth
                    Box(
                        Modifier.width(chipWidth).height(48.dp)
                            .combinedClickable(
                                onClick = {
                                    if (yearMode) {
                                        val target = "$item-01"
                                        yearMode = false
                                        onMonthChange(if (target < minMonth) minMonth else target)
                                    } else {
                                        onMonthChange(item)
                                    }
                                },
                                onLongClick = {
                                    if (!yearMode) {
                                        yearCursor = month.substring(0, 4)
                                        yearMode = true
                                    } else {
                                        yearMode = false
                                    }
                                },
                                onDoubleClick = {
                                    yearMode = false
                                    onMonthChange(currentMonth)
                                },
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            if (yearMode) item else "${item.substring(5, 7)}/${item.substring(2, 4)}",
                            color = when {
                                selected -> Color.White
                                isCurrent -> Verde
                                else -> Cinza
                            },
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Normal,
                            fontSize = if (yearMode) 17.sp else 15.sp,
                        )
                    }
                }
            }
        }
        IconButton(onClick = { nudge(1) }, modifier = Modifier.size(48.dp)) {
            Icon(Icons.Filled.KeyboardArrowRight, "Próximo", tint = Hero, modifier = Modifier.size(30.dp))
        }
    }
    }
    Text(
        if (yearMode) "Toque num ano para ir a janeiro · segure para voltar aos meses"
        else "Segure o mês do centro para virar ano · dois toques voltam ao mês de hoje",
        fontSize = 10.sp, color = Cinza,
        modifier = Modifier.fillMaxWidth().padding(horizontal = 12.dp),
    )
}

@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun ResumoMes(
    view: MonthView,
    collapse: Float,
    onToggle: () -> Unit,
    onProof: (String) -> Unit,
) {
    val modules = buildList {
        if (view.showBudgetCard && view.budget != null) add("Orçamento")
        if (view.wishlistOn && view.wish != null) add("Programação")
        if (view.showSavingsCard && view.savings != null) add("Poupança")
    }
    if (modules.isEmpty()) return
    val pagerState = rememberPagerState(pageCount = { modules.size })
    val expandedHeight = 300.dp
    val height = 48.dp + (expandedHeight - 48.dp) * (1f - collapse)
    Box(
        Modifier.padding(horizontal = 6.dp, vertical = 4.dp).fillMaxWidth().height(height)
            .clip(RoundedCornerShape(16.dp)).background(ResumoFundo)
            .border(1.dp, Color(0xFFA7F3D0), RoundedCornerShape(16.dp)),
    ) {
        Column(Modifier.fillMaxSize().padding(horizontal = 14.dp, vertical = 8.dp)) {
            Row(
                Modifier.fillMaxWidth().height(32.dp).clickable { onToggle() },
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Resumo do mês", fontWeight = FontWeight.Bold, color = Hero, fontSize = 15.sp)
                Spacer(Modifier.weight(1f))
                if (modules.size > 1) {
                    repeat(modules.size) { i ->
                        Box(
                            Modifier.size(if (pagerState.currentPage == i) 8.dp else 6.dp)
                                .clip(CircleShape)
                                .background(if (pagerState.currentPage == i) Hero else Color(0xFF94A3B8)),
                        )
                        Spacer(Modifier.width(5.dp))
                    }
                }
                Text(if (collapse > 0.5f) "▸" else "▾", color = Hero, fontSize = 16.sp)
            }
            if (collapse < 0.92f) {
                Box(Modifier.weight(1f).alpha((1f - collapse * 1.4f).coerceIn(0f, 1f))) {
                    if (modules.size == 1) {
                        ResumoPage(modules[0], view, onProof)
                    } else {
                        HorizontalPager(state = pagerState, modifier = Modifier.fillMaxSize()) { page ->
                            ResumoPage(modules[page], view, onProof)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ResumoPage(name: String, view: MonthView, onProof: (String) -> Unit) {
    Column(Modifier.fillMaxSize()) {
        Box(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
            Column(Modifier.fillMaxWidth().padding(top = 4.dp, bottom = 8.dp)) {
                when (name) {
                    "Orçamento" -> BudgetPage(view.budget!!)
                    "Programação" -> WishPage(view.wish!!)
                    else -> SavingsPage(view.savings!!, onProof)
                }
            }
        }
        Button(
            onClick = { onProof("Cadastrar / alterar ${name.lowercase()}") },
            colors = ButtonDefaults.buttonColors(containerColor = Hero),
            modifier = Modifier.align(Alignment.CenterHorizontally).height(40.dp),
        ) { Text("Cadastrar / alterar ${name.lowercase()} ›", fontWeight = FontWeight.Bold, fontSize = 13.sp) }
    }
}

@Composable
private fun BudgetPage(budget: BudgetSummary) {
    Text("Orçamento", fontWeight = FontWeight.Bold, color = Hero, fontSize = 16.sp)
    Text(
        "Orçado ${formatBRL(budget.budgetedCents)} · Gasto ${formatBRL(budget.spentCents)} · falta ${formatBRL(budget.remainingCents)}",
        fontSize = 12.sp, color = Cinza,
    )
    Spacer(Modifier.height(8.dp))
    if (budget.items.isEmpty()) {
        Text("Nenhum orçamento ativo", color = Cinza, fontSize = 13.sp)
        return
    }
    val groups = budget.items.groupBy { it.label.substringBefore(" ▸ ") }
    var openGroup by remember(budget) { mutableStateOf<String?>(null) }
    for ((groupName, items) in groups) {
        val topItems = items.filter { !it.partOfParent }
        val amount = topItems.sumOf { it.amountCents }
        val spent = topItems.sumOf { it.spentCents }
        val remaining = topItems.sumOf { it.remainingCents }
        val open = openGroup == groupName
        Column(
            Modifier.fillMaxWidth().padding(vertical = 3.dp)
                .clip(RoundedCornerShape(12.dp)).background(Color.White.copy(alpha = 0.72f))
                .clickable { openGroup = if (open) null else groupName }
                .padding(horizontal = 10.dp, vertical = 8.dp)
                .animateContentSize(spring(stiffness = Spring.StiffnessMediumLow)),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(if (open) "▾" else "▸", color = Hero, fontWeight = FontWeight.Bold)
                Spacer(Modifier.width(6.dp))
                Column(Modifier.weight(1f)) {
                    Text(groupName, fontWeight = FontWeight.Bold, color = Tinta, fontSize = 14.sp)
                    Text(
                        "Orçado ${formatBRL(amount)} · Gasto ${formatBRL(spent)}",
                        fontSize = 11.sp, color = Cinza,
                    )
                }
                Text(
                    "falta ${formatBRL(remaining)}",
                    fontWeight = FontWeight.Bold, fontSize = 13.sp,
                    color = if (remaining < 0) Vermelho else Tinta,
                )
            }
            Spacer(Modifier.height(6.dp))
            LinearProgressIndicator(
                progress = { if (amount > 0) (spent.toFloat() / amount).coerceIn(0f, 1f) else 0f },
                modifier = Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(50)),
                color = Hero, trackColor = Borda,
            )
            AnimatedVisibility(
                visible = open,
                enter = expandVertically(spring(stiffness = Spring.StiffnessMediumLow)) + fadeIn(),
                exit = shrinkVertically(spring(stiffness = Spring.StiffnessMediumLow)) + fadeOut(),
            ) {
                Column(Modifier.padding(top = 8.dp, start = 18.dp)) {
                    val withSubs = items.filter { it.subs.isNotEmpty() }
                    if (withSubs.isNotEmpty()) {
                        for (item in withSubs) {
                            val budgetedSubs = item.subs.filter { (it.budgetCents ?: 0) > 0 }
                            val resto = item.subs.filter { (it.budgetCents ?: 0) <= 0 }.sumOf { it.spentCents }
                            val rows = budgetedSubs.map { sub ->
                                if (sub.name == "Restante") sub.copy(spentCents = sub.spentCents + resto) else sub
                            }
                            for (sub in rows) {
                                ResumoLine(
                                    sub.name,
                                    "Orçado ${formatBRL(sub.budgetCents ?: 0)} · Gasto ${formatBRL(sub.spentCents)}",
                                    "falta ${formatBRL((sub.budgetCents ?: 0) - sub.spentCents)}",
                                )
                            }
                            if (budgetedSubs.isEmpty()) {
                                for (sub in item.subs) {
                                    ResumoLine(sub.name, "Gasto ${formatBRL(sub.spentCents)}", formatBRL(sub.spentCents))
                                }
                            }
                        }
                    } else {
                        for (item in items) {
                            ResumoLine(
                                item.label.substringAfter(" ▸ ", item.label),
                                "Orçado ${formatBRL(item.amountCents)} · Gasto ${formatBRL(item.spentCents)}",
                                "falta ${formatBRL(item.remainingCents)}",
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun WishPage(wish: WishSummary) {
    Text("Programação", fontWeight = FontWeight.Bold, color = Color(0xFFB45309), fontSize = 16.sp)
    Text(
        "Cabe neste mês ${formatBRL(wish.planoCents)} · ${wish.totalItems} ${if (wish.totalItems == 1) "item" else "itens"}",
        fontSize = 12.sp, color = Cinza,
    )
    wish.message?.let {
        Spacer(Modifier.height(4.dp))
        Text(it, fontSize = 12.sp, color = Cinza)
    }
    Spacer(Modifier.height(8.dp))
    val visible = wish.classes.filter { it.cabeCents > 0 }
    if (visible.isEmpty()) {
        Text(
            if (wish.totalItems == 0) "Nenhum item programado" else "Nada cabe neste mês",
            color = Cinza, fontSize = 13.sp,
        )
        return
    }
    var openClass by remember(wish) { mutableStateOf<String?>(null) }
    for (cls in visible) {
        val open = openClass == cls.cls
        Column(
            Modifier.fillMaxWidth().padding(vertical = 3.dp)
                .clip(RoundedCornerShape(12.dp)).background(Color.White.copy(alpha = 0.72f))
                .clickable { openClass = if (open) null else cls.cls }
                .padding(horizontal = 10.dp, vertical = 8.dp)
                .animateContentSize(spring(stiffness = Spring.StiffnessMediumLow)),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text(if (open) "▾" else "▸", color = Color(0xFFB45309), fontWeight = FontWeight.Bold)
                Spacer(Modifier.width(6.dp))
                Column(Modifier.weight(1f)) {
                    Text(cls.label, fontWeight = FontWeight.Bold, color = Tinta, fontSize = 14.sp)
                    Text("Falta ${formatBRL(cls.faltaCents)}", fontSize = 11.sp, color = Cinza)
                }
                Text("cabe ${formatBRL(cls.cabeCents)}", fontWeight = FontWeight.Bold, color = Tinta, fontSize = 13.sp)
            }
            AnimatedVisibility(visible = open) {
                Column(Modifier.padding(top = 8.dp, start = 18.dp)) {
                    for (item in cls.items) {
                        ResumoLine(
                            item.description,
                            "Alvo ${formatBRL(item.targetCents)} · reservado ${formatBRL(item.reservedCents)}",
                            if (item.pronto) "Pronto" else "falta ${formatBRL(item.faltaCents)}",
                        )
                        LinearProgressIndicator(
                            progress = { (item.pct / 100f).coerceIn(0f, 1f) },
                            modifier = Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(50)),
                            color = Color(0xFFB45309), trackColor = Borda,
                        )
                        Spacer(Modifier.height(6.dp))
                    }
                }
            }
        }
    }
}

@Composable
private fun SavingsPage(savings: SavingsSummary, onProof: (String) -> Unit) {
    Text("Poupança", fontWeight = FontWeight.Bold, color = Color(0xFF0F766E), fontSize = 16.sp)
    if (savings.planCount == 0) {
        Text("Nenhuma meta ativa", color = Cinza, fontSize = 13.sp)
        return
    }
    Spacer(Modifier.height(6.dp))
    ResumoLine("Planejado", "planos do mês", formatBRL(savings.plannedCents))
    savings.closingSuggestionCents?.let {
        ResumoLine("Fechamento", "sugestão do mês", formatBRL(it))
    }
    if (savings.hasPendingClosing) {
        ResumoLine("Fechamento", "estimativa pendente", "aguardando")
    }
    ResumoLine("Programado", "total do mês", formatBRL(savings.programadoCents))
    ResumoLine("Já guardado", "transferido no mês", formatBRL(savings.effectedCents))
    ResumoLine("Falta", "para completar", formatBRL(savings.remainingCents))
    if (savings.closingSuggestionCents != null) {
        Spacer(Modifier.height(8.dp))
        OutlinedButton(onClick = { onProof("Efetivar fechamento") }) {
            Text("Efetivar fechamento")
        }
    }
}

@Composable
private fun ResumoLine(title: String, subtitle: String, value: String) {
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text(title, fontSize = 13.sp, color = Tinta, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text(subtitle, fontSize = 11.sp, color = Cinza, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        Text(value, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = Tinta)
    }
}

@Composable
private fun TodayDivider() {
    Row(Modifier.fillMaxWidth().padding(vertical = 2.dp), verticalAlignment = Alignment.CenterVertically) {
        HorizontalDivider(Modifier.weight(1f), color = VerdeClaro)
        Text(
            "Hoje", color = Verde, fontWeight = FontWeight.Bold, fontSize = 12.sp,
            modifier = Modifier.padding(horizontal = 10.dp),
        )
        HorizontalDivider(Modifier.weight(1f), color = VerdeClaro)
    }
}

@Composable
private fun DayHeader(day: FlowDay) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 2.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "${weekdayShort(day.date)} · ${ymdToBr(day.date).take(5)}",
            fontWeight = FontWeight.Bold, fontSize = 14.sp, color = Tinta,
        )
        Spacer(Modifier.weight(1f))
        if (day.prevCents != null && day.efetCents != null) {
            Box(
                Modifier.clip(RoundedCornerShape(50)).background(Color.White)
                    .border(1.dp, Borda, RoundedCornerShape(50))
                    .padding(horizontal = 10.dp, vertical = 4.dp),
            ) {
                Text(
                    "Prev. ${formatBRL(day.prevCents)} · Efet. ${formatBRL(day.efetCents)}",
                    fontSize = 12.sp, color = Cinza, fontWeight = FontWeight.SemiBold,
                )
            }
        }
    }
}

@Composable
private fun StatusPill(status: String, settled: Boolean, income: Boolean, shifted: Boolean) {
    val color = when {
        settled -> Cinza
        status.startsWith("Venceu") || status == "Vencida" -> Vermelho
        income -> Verde
        else -> Vermelho
    }
    Box(
        Modifier.padding(top = 3.dp).clip(RoundedCornerShape(50))
            .background(color.copy(alpha = 0.12f)).padding(horizontal = 8.dp, vertical = 2.dp),
    ) {
        Text(
            if (shifted) "$status →" else status,
            fontSize = 11.sp, color = color, fontWeight = FontWeight.Bold,
        )
    }
}

@Composable
private fun FixedDot() {
    Box(
        Modifier.size(15.dp).clip(CircleShape).background(Color.Black),
        contentAlignment = Alignment.Center,
    ) {
        Text("✓", color = Color.White, fontSize = 10.sp, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun InstallmentPill(label: String) {
    Box(
        Modifier.clip(RoundedCornerShape(50)).background(Color(0xFFF1F5F9))
            .padding(horizontal = 8.dp, vertical = 2.dp),
    ) {
        Text(label, fontSize = 11.sp, color = Cinza, fontWeight = FontWeight.Bold)
    }
}

@Composable
private fun SwipeCard(
    primaryLabel: String?,
    leftLabels: List<String>,
    primaryIncome: Boolean,
    onProof: (String) -> Unit,
    content: @Composable () -> Unit,
) {
    val offset = remember { Animatable(0f) }
    val scope = rememberCoroutineScope()
    val density = LocalDensity.current
    val threshold = with(density) { 96.dp.toPx() }
    val maxOffset = with(density) { 168.dp.toPx() }
    Box(Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp))) {
        Row(Modifier.matchParentSize()) {
            Box(
                Modifier.weight(1f).fillMaxHeight()
                    .background(if (primaryIncome) Verde else Vermelho)
                    .padding(start = 18.dp),
                contentAlignment = Alignment.CenterStart,
            ) {
                Text(primaryLabel ?: "", color = Color.White, fontWeight = FontWeight.Bold)
            }
            Box(
                Modifier.weight(1f).fillMaxHeight().background(Color(0xFF334155))
                    .padding(end = 18.dp),
                contentAlignment = Alignment.CenterEnd,
            ) {
                Text(
                    leftLabels.joinToString(" · "),
                    color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp,
                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Box(
            Modifier.offset { IntOffset(offset.value.roundToInt(), 0) }
                .fillMaxWidth().background(Color.White)
                .pointerInput(primaryLabel, leftLabels) {
                    detectHorizontalDragGestures(
                        onDragEnd = {
                            scope.launch {
                                when {
                                    offset.value > threshold && primaryLabel != null -> onProof(primaryLabel)
                                    offset.value < -threshold && leftLabels.isNotEmpty() ->
                                        onProof(leftLabels.joinToString(" / "))
                                }
                                offset.animateTo(
                                    0f,
                                    spring(dampingRatio = 0.72f, stiffness = Spring.StiffnessMediumLow),
                                )
                            }
                        },
                        onDragCancel = {
                            scope.launch {
                                offset.animateTo(
                                    0f,
                                    spring(dampingRatio = 0.72f, stiffness = Spring.StiffnessMediumLow),
                                )
                            }
                        },
                        onHorizontalDrag = { change, drag ->
                            change.consume()
                            scope.launch {
                                val min = if (leftLabels.isEmpty()) 0f else -maxOffset
                                val max = if (primaryLabel == null) 0f else maxOffset
                                offset.snapTo((offset.value + drag).coerceIn(min, max))
                            }
                        },
                    )
                },
        ) { content() }
    }
}

@Composable
private fun EntryCard(
    entry: FlowEntry,
    expanded: Boolean,
    onToggleExpand: () -> Unit,
    onProof: (String) -> Unit,
) {
    Column {
        SwipeCard(
            primaryLabel = entry.primaryLabel,
            leftLabels = entry.leftLabels,
            primaryIncome = entry.income || entry.primaryLabel?.contains("Receber") == true,
            onProof = onProof,
        ) {
            Column(
                Modifier.fillMaxWidth()
                    .then(if (entry.expandable) Modifier.clickable { onToggleExpand() } else Modifier)
                    .padding(horizontal = 14.dp, vertical = 11.dp)
                    .animateContentSize(spring(stiffness = Spring.StiffnessMediumLow)),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (entry.expandable) {
                        Text(
                            if (expanded) "▾" else "▸",
                            color = Hero, fontWeight = FontWeight.Bold, fontSize = 16.sp,
                            modifier = Modifier.padding(end = 8.dp),
                        )
                    }
                    Column(Modifier.weight(1f)) {
                        Text(
                            entry.title, fontSize = 15.sp, fontWeight = FontWeight.SemiBold,
                            color = if (entry.settled) Cinza else Tinta,
                            maxLines = 1, overflow = TextOverflow.Ellipsis,
                        )
                        Row(
                            Modifier.padding(top = 2.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(6.dp),
                        ) {
                            if (entry.fixed) FixedDot()
                            entry.installmentLabel?.let { InstallmentPill(it) }
                            if (entry.subtitle.isNotEmpty()) {
                                Text(
                                    entry.subtitle, fontSize = 12.sp, color = Cinza,
                                    maxLines = 1, overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                    Column(horizontalAlignment = Alignment.End) {
                        Text(
                            entry.amountText, fontSize = 15.sp, fontWeight = FontWeight.Bold,
                            color = when {
                                entry.settled -> Color(0xFF94A3B8)
                                entry.transfer -> Color(0xFF334155)
                                entry.income -> Verde
                                entry.signedCents > 0 -> Verde
                                entry.signedCents < 0 -> Vermelho
                                else -> Cinza
                            },
                        )
                        entry.status?.let {
                            StatusPill(it, entry.settled, entry.income || entry.signedCents > 0, entry.shifted)
                        }
                    }
                }
                entry.progress?.let { progress ->
                    Spacer(Modifier.height(8.dp))
                    LinearProgressIndicator(
                        progress = { progress.coerceIn(0f, 1f) },
                        modifier = Modifier.fillMaxWidth().height(5.dp).clip(RoundedCornerShape(50)),
                        color = Hero, trackColor = Borda,
                    )
                }
            }
        }
        AnimatedVisibility(
            visible = expanded && entry.children.isNotEmpty(),
            enter = expandVertically(spring(stiffness = Spring.StiffnessMediumLow)) + fadeIn(),
            exit = shrinkVertically(spring(stiffness = Spring.StiffnessMediumLow)) + fadeOut(),
        ) {
            Row(Modifier.padding(start = 8.dp, top = 6.dp)) {
                Box(
                    Modifier.width(4.dp).fillMaxHeight().clip(RoundedCornerShape(50))
                        .background(if (entry.settled) Color(0xFF94A3B8) else Color(0xFF475569)),
                )
                Column(
                    Modifier.padding(start = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                ) {
                    for (child in entry.children) {
                        ChildCard(child, onProof)
                    }
                }
            }
        }
    }
}

@Composable
private fun ChildCard(child: FlowChild, onProof: (String) -> Unit) {
    SwipeCard(
        primaryLabel = child.primaryLabel,
        leftLabels = child.leftLabels,
        primaryIncome = child.signedCents > 0,
        onProof = onProof,
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 9.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Column(Modifier.weight(1f)) {
                    Text(
                        child.title, fontSize = 13.sp, fontWeight = FontWeight.SemiBold,
                        color = if (child.settled) Cinza else Tinta,
                        maxLines = 1, overflow = TextOverflow.Ellipsis,
                    )
                    Row(
                        Modifier.padding(top = 2.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        if (child.fixed) FixedDot()
                        child.installmentLabel?.let { InstallmentPill(it) }
                        if (child.subtitle.isNotEmpty()) {
                            Text(
                                child.subtitle, fontSize = 11.sp, color = Cinza,
                                maxLines = 1, overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text(
                        child.amountText ?: formatSignedBRL(child.signedCents),
                        fontSize = 13.sp, fontWeight = FontWeight.Bold,
                        color = when {
                            child.settled -> Color(0xFF94A3B8)
                            child.signedCents > 0 -> Verde
                            child.signedCents < 0 -> Vermelho
                            else -> Cinza
                        },
                    )
                    if (child.status.isNotEmpty()) {
                        StatusPill(child.status, child.settled, child.signedCents > 0, child.shifted)
                    }
                }
            }
            child.progress?.let { progress ->
                Spacer(Modifier.height(6.dp))
                LinearProgressIndicator(
                    progress = { progress.coerceIn(0f, 1f) },
                    modifier = Modifier.fillMaxWidth().height(4.dp).clip(RoundedCornerShape(50)),
                    color = Hero, trackColor = Borda,
                )
            }
        }
    }
}
