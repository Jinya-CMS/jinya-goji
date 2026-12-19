package web

import (
	"log/slog"
	"net/http"
	"os"
	"path"
	"slices"
	"strconv"
	"strings"

	"github.com/davidbyttow/govips/v2/vips"
	"github.com/gorilla/mux"
	"jinya.de/goji/database"
	"jinya.de/goji/storage"
)

func serveConvertedImage(targetPath string, targetWidth *int, targetFileType *vips.ImageType, w http.ResponseWriter) {
	slog.Debug("Read image file into buffer", "path", targetPath)
	image, err := vips.LoadImageFromFile(targetPath, vips.NewImportParams())
	if err != nil {
		slog.Error("Error loading image", "error", err)
		http.Error(w, "Error loading image", http.StatusInternalServerError)
		return
	}
	defer image.Close()

	slog.Debug("Determine image size", "path", targetPath)
	if targetWidth != nil && *targetWidth < 7680 {
		slog.Debug("Calculate the image scale factor", "path", targetPath)
		scaleFactor := float64(*targetWidth) / float64(image.Width())

		slog.Debug("Calculated the scale factor, resizing now", "width", targetWidth, "scaleFactor", scaleFactor)
		err := image.Resize(scaleFactor, vips.KernelAuto)
		if err != nil {
			slog.Error("Failed to resize the image", "path", targetPath, "error", err)
			http.Error(w, "Error loading image", http.StatusInternalServerError)
			return
		}

	}

	slog.Debug("Determine the image type of the resized image", "path", targetPath)
	imgType := image.Format()
	if targetFileType != nil && imgType != *targetFileType {
		imgType = *targetFileType
	}

	var result []byte

	switch imgType {
	case vips.ImageTypeJPEG:
		result, _, err = image.ExportJpeg(vips.NewJpegExportParams())
		break
	case vips.ImageTypeWEBP:
		result, _, err = image.ExportWebp(vips.NewWebpExportParams())
		break
	case vips.ImageTypePNG:
		result, _, err = image.ExportPng(vips.NewPngExportParams())
		break
	case vips.ImageTypeGIF:
		result, _, err = image.ExportGIF(vips.NewGifExportParams())
		break
	default:
		http.Error(w, "Unsupported image type", http.StatusInternalServerError)
		return
	}

	if err != nil {
		slog.Error("Failed to export image", "path", targetPath, "error", err)
		http.Error(w, "Failed to export image", http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "image/"+vips.ImageTypes[imgType])
	w.Header().Set("Content-Length", strconv.Itoa(len(result)))

	_, _ = w.Write(result)
}

func jinyaContent(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	hash := vars["hash"]

	if !database.FilePathExists("/jinya-content/" + hash) {
		http.NotFound(w, r)
	} else {
		http.ServeFile(w, r, path.Join(storage.GetStoragePath(), hash))
	}
}

func imagePhp(w http.ResponseWriter, r *http.Request) {
	width := r.URL.Query().Get("width")
	imageType := r.URL.Query().Get("type")
	queryId := r.URL.Query().Get("id")
	id, err := strconv.Atoi(queryId)
	if err != nil {
		http.NotFound(w, r)
		return
	}

	var targetWidth *int
	parsedWidth, err := strconv.Atoi(width)
	if err != nil {
		targetWidth = nil
	} else {
		targetWidth = &parsedWidth
	}

	imageType = strings.ToLower(imageType)
	var targetType *vips.ImageType
	if slices.Contains([]string{"webp", "png", "jpeg", "jpg"}, imageType) {
		switch imageType {
		case "webp":
			targetType = new(vips.ImageTypeWEBP)
			break
		case "png":
			targetType = new(vips.ImageTypePNG)
			break
		case "jpg":
		case "jpeg":
			targetType = new(vips.ImageTypeJPEG)
			break
		}
	}

	file, err := database.FindFileById(id)
	if err != nil {
		http.NotFound(w, r)
		return
	}

	_, targetPath := path.Split(file.Path)
	targetPath = path.Join(storage.GetStoragePath(), targetPath)

	if strings.HasPrefix(file.Type, "image/") {
		serveConvertedImage(targetPath, targetWidth, targetType, w)
	} else {
		http.ServeFile(w, r, targetPath)
	}
}

func themeAsset(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	themeName := vars["themeName"]
	assetName := vars["assetName"]

	asset, err := database.FindThemeAssetByThemeAndName(themeName, assetName)
	if err != nil {
		http.NotFound(w, r)
		return
	}

	http.ServeFile(w, r, asset.Path)
}

func themeCache(w http.ResponseWriter, r *http.Request) {
	vars := mux.Vars(r)
	theme := vars["themeName"]
	file := vars["file"]
	if file == "cache-status.yaml" {
		http.NotFound(w, r)
		return
	}

	fullPath := path.Join(os.Getenv("CACHE_PATH"), theme, file)
	http.ServeFile(w, r, fullPath)
}
